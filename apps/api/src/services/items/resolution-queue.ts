import {
  AI_RETRY_WINDOW_HOURS,
  MAX_AI_ATTEMPTS,
  MAX_AI_BATCH,
  MAX_AI_RESOLUTIONS_PER_TENANT_PER_DAY,
  normalizeText,
  parseItemText,
  uuidv7,
  type UnitCode,
} from "@pantry/shared";
import { and, eq, gt, inArray, lt, sql } from "drizzle-orm";
import type { Logger } from "pino";

import type { Executor } from "../../db/client.js";
import { aiUsage } from "../../db/schema/ai-usage.js";
import { listItems } from "../../db/schema/list-items.js";
import { productAliases } from "../../db/schema/product-aliases.js";
import { products } from "../../db/schema/products.js";
import type { AiAnswer, AiRequestItem, ItemResolver } from "../ai/types.js";
import {
  publishProducts,
  publishUpserted,
  recordUse,
  selectItems,
  type ItemDeps,
} from "./items.service.js";
import { resolveItemText } from "./resolve.js";

/**
 * Step 4 of the resolution (docs/list-items.md §5.3): items left `pending` by
 * steps 1–3 are handed to the AI after the mutation has answered. Items of the
 * same tenant queued together — the usual outcome of an offline flush — go out
 * in a single call.
 */
export interface ResolutionQueue {
  enqueue(tenantId: string, itemIds: readonly string[]): void;
  /** Queues again what a restart left `pending`. */
  requeuePending(): Promise<number>;
  /** Puts recent `failed` items with attempts left back in the queue. */
  retryFailed(): Promise<number>;
  /** Resolves when nothing is queued nor running. */
  idle(): Promise<void>;
  stop(): Promise<void>;
}

export interface ResolutionQueueDeps {
  /** Read at use: the event bus is replaced once the realtime server is up. */
  deps: ItemDeps;
  resolver: ItemResolver;
  logger: Logger;
  /** Wait that lets a burst of creations land in the same call. */
  debounceMs?: number;
  maxPerTenantPerDay?: number;
}

type PendingItem = {
  id: string;
  rawText: string;
  quantity: number | null;
  unitCode: UnitCode | null;
};

type Touched = { itemIds: string[]; productIds: Set<string> };

export const createResolutionQueue = (
  options: ResolutionQueueDeps,
): ResolutionQueue => {
  const { deps, resolver, logger } = options;
  const debounceMs = options.debounceMs ?? 300;
  const maxPerDay =
    options.maxPerTenantPerDay ?? MAX_AI_RESOLUTIONS_PER_TENANT_PER_DAY;

  const waiting = new Map<string, Set<string>>();
  let timer: NodeJS.Timeout | null = null;
  let running: Promise<void> | null = null;
  let stopped = false;

  const schedule = (): void => {
    if (stopped || timer !== null || running !== null) return;
    if (waiting.size === 0) return;
    timer = setTimeout(start, debounceMs);
    timer.unref();
  };

  const start = (): void => {
    timer = null;
    if (running !== null) return;
    running = drainAll().finally(() => {
      running = null;
      schedule();
    });
  };

  const drainAll = async (): Promise<void> => {
    while (!stopped) {
      const next = waiting.entries().next();
      if (next.done) return;
      const [tenantId, ids] = next.value;
      waiting.delete(tenantId);
      try {
        await drainTenant(tenantId, [...ids]);
      } catch (error) {
        logger.error({ error, tenantId }, "AI resolution failed.");
      }
    }
  };

  const drainTenant = async (
    tenantId: string,
    ids: string[],
  ): Promise<void> => {
    const touched: Touched = { itemIds: [], productIds: new Set() };

    // A text may have become known since the item was queued (an alias
    // learned meanwhile): steps 1–3 again spare it the call.
    const toAsk = await deps.db.transaction(async (tx) => {
      const items = await pendingItems(tx, tenantId, ids);
      const left: Array<PendingItem & AiRequestItem> = [];
      for (const item of items) {
        const text = parseItemText(item.rawText).name;
        if (!normalizeText(text)) {
          // Nothing the AI could read: failed, and not worth a retry.
          if (await markFailed(tx, [item.id], MAX_AI_ATTEMPTS)) {
            touched.itemIds.push(item.id);
          }
          continue;
        }
        const resolution = await resolveItemText(tx, tenantId, item.rawText);
        if (resolution.status === "resolved") {
          if (await link(tx, tenantId, item, resolution.productId, null)) {
            touched.itemIds.push(item.id);
            touched.productIds.add(resolution.productId);
          }
          continue;
        }
        left.push({
          ...item,
          ref: String(left.length + 1),
          text,
          candidates: resolution.candidates.map(
            ({ id, name, categoryCode }) => ({
              id,
              name,
              categoryCode,
            }),
          ),
        });
      }
      return left;
    });

    for (let i = 0; i < toAsk.length; i += MAX_AI_BATCH) {
      const chunk = toAsk.slice(i, i + MAX_AI_BATCH);
      await askChunk(tenantId, chunk, touched);
    }

    await publish(tenantId, touched);
  };

  const askChunk = async (
    tenantId: string,
    chunk: Array<PendingItem & AiRequestItem>,
    touched: Touched,
  ): Promise<void> => {
    const ids = chunk.map((item) => item.id);

    if (!(await reserveQuota(deps.db, tenantId, chunk.length, maxPerDay))) {
      logger.warn({ tenantId, items: chunk.length }, "AI quota exhausted.");
      // The quota is not the item's fault: no attempt is spent.
      if (await markFailed(deps.db, ids, 0)) touched.itemIds.push(...ids);
      return;
    }

    const answers = await resolver.resolve(
      chunk.map(({ ref, text, quantity, unitCode, candidates }) => ({
        ref,
        text,
        quantity,
        unitCode,
        candidates,
      })),
    );

    await deps.db.transaction(async (tx) => {
      // Items corrected or deleted during the call are left alone, and no
      // product is created for them.
      const still = await tx
        .select({ id: listItems.id })
        .from(listItems)
        .where(
          and(inArray(listItems.id, ids), eq(listItems.resolution, "pending")),
        )
        .for("update");
      const stillPending = new Set(still.map((row) => row.id));

      const failed: string[] = [];
      for (const item of chunk.filter((it) => stillPending.has(it.id))) {
        const answer = answers?.get(item.ref);
        if (!answer) {
          failed.push(item.id);
          continue;
        }
        const productId = await productOfAnswer(tx, tenantId, answer);
        if (!productId) {
          failed.push(item.id);
          continue;
        }
        await learnAiAlias(tx, tenantId, item.rawText, productId);
        if (await link(tx, tenantId, item, productId, answer)) {
          touched.itemIds.push(item.id);
          touched.productIds.add(productId);
        }
      }
      if (await markFailed(tx, failed, 1)) touched.itemIds.push(...failed);
    });
  };

  const publish = async (tenantId: string, touched: Touched): Promise<void> => {
    if (touched.itemIds.length > 0) {
      publishUpserted(
        deps,
        await selectItems(deps.db, inArray(listItems.id, touched.itemIds)),
      );
    }
    publishProducts(deps, tenantId, [...touched.productIds]);
  };

  return {
    enqueue: (tenantId, itemIds) => {
      if (stopped || itemIds.length === 0) return;
      const set = waiting.get(tenantId) ?? new Set<string>();
      for (const id of itemIds) set.add(id);
      waiting.set(tenantId, set);
      schedule();
    },

    requeuePending: async () => {
      const rows = await deps.db
        .select({ id: listItems.id, tenantId: listItems.tenantId })
        .from(listItems)
        .where(eq(listItems.resolution, "pending"));
      enqueueRows(rows);
      return rows.length;
    },

    retryFailed: async () => {
      const rows = await deps.db
        .update(listItems)
        .set({ resolution: "pending", updatedAt: sql`now()` })
        .where(
          and(
            eq(listItems.resolution, "failed"),
            lt(listItems.aiAttempts, MAX_AI_ATTEMPTS),
            gt(
              listItems.createdAt,
              sql`now() - make_interval(hours => ${AI_RETRY_WINDOW_HOURS})`,
            ),
          ),
        )
        .returning({ id: listItems.id, tenantId: listItems.tenantId });
      if (rows.length === 0) return 0;

      publishUpserted(
        deps,
        await selectItems(
          deps.db,
          inArray(
            listItems.id,
            rows.map((row) => row.id),
          ),
        ),
      );
      enqueueRows(rows);
      return rows.length;
    },

    idle: async () => {
      while (timer !== null || running !== null) {
        if (timer !== null) {
          clearTimeout(timer);
          start();
        }
        await running;
      }
    },

    stop: async () => {
      stopped = true;
      if (timer !== null) clearTimeout(timer);
      timer = null;
      if (running === null) return;
      const completed = await Promise.race([
        running.then(() => true),
        new Promise<false>((resolve) => {
          setTimeout(() => resolve(false), 5_000).unref();
        }),
      ]);
      if (!completed) {
        logger.warn("Shutdown: AI resolution not completed within timeout");
      }
    },
  };

  function enqueueRows(rows: Array<{ id: string; tenantId: string }>): void {
    const byTenant = new Map<string, string[]>();
    for (const row of rows) {
      byTenant.set(row.tenantId, [
        ...(byTenant.get(row.tenantId) ?? []),
        row.id,
      ]);
    }
    if (stopped) return;
    for (const [tenantId, ids] of byTenant) {
      const set = waiting.get(tenantId) ?? new Set<string>();
      for (const id of ids) set.add(id);
      waiting.set(tenantId, set);
    }
    schedule();
  }
};

const pendingItems = async (
  tx: Executor,
  tenantId: string,
  ids: string[],
): Promise<PendingItem[]> => {
  const rows = await tx
    .select({
      id: listItems.id,
      rawText: listItems.rawText,
      quantity: listItems.quantity,
      unitCode: listItems.unitCode,
    })
    .from(listItems)
    .where(
      and(
        eq(listItems.tenantId, tenantId),
        inArray(listItems.id, ids),
        eq(listItems.resolution, "pending"),
      ),
    )
    .orderBy(listItems.createdAt, listItems.id);
  return rows.map((row) => ({
    ...row,
    unitCode: row.unitCode as UnitCode | null,
  }));
};

/**
 * Reserves `count` resolutions of today's quota, or none: the conditional
 * upsert makes the check and the increment one step.
 */
const reserveQuota = async (
  db: Executor,
  tenantId: string,
  count: number,
  max: number,
): Promise<boolean> => {
  if (count > max) return false;
  const rows = await db
    .insert(aiUsage)
    .values({ tenantId, day: sql`(now() at time zone 'utc')::date`, count })
    .onConflictDoUpdate({
      target: [aiUsage.tenantId, aiUsage.day],
      set: { count: sql`${aiUsage.count} + excluded.count` },
      setWhere: sql`${aiUsage.count} + excluded.count <= ${max}`,
    })
    .returning({ count: aiUsage.count });
  return rows.length > 0;
};

/**
 * The product of an answer: the candidate it named, or one with its name.
 * A name the catalog already has, once normalized, leads to that product and
 * leaves its category as the tenant filed it.
 */
const productOfAnswer = async (
  tx: Executor,
  tenantId: string,
  answer: AiAnswer,
): Promise<string | null> => {
  if (answer.productId) {
    const [product] = await tx
      .select({ id: products.id })
      .from(products)
      .where(
        and(eq(products.id, answer.productId), eq(products.tenantId, tenantId)),
      )
      .limit(1);
    return product?.id ?? null;
  }

  const normalizedName = normalizeText(answer.name);
  await tx
    .insert(products)
    .values({
      id: uuidv7(),
      tenantId,
      name: answer.name,
      normalizedName,
      categoryCode: answer.categoryCode,
      origin: "ai",
    })
    .onConflictDoNothing({
      target: [products.tenantId, products.normalizedName],
    });

  const [product] = await tx
    .select({ id: products.id })
    .from(products)
    .where(
      and(
        eq(products.tenantId, tenantId),
        eq(products.normalizedName, normalizedName),
      ),
    )
    .limit(1);
  return product?.id ?? null;
};

/** An AI alias never replaces one already there, a user correction least of all. */
const learnAiAlias = async (
  tx: Executor,
  tenantId: string,
  rawText: string,
  productId: string,
): Promise<void> => {
  const normalizedText = normalizeText(parseItemText(rawText).name);
  if (!normalizedText) return;
  await tx
    .insert(productAliases)
    .values({ tenantId, normalizedText, productId, source: "ai" })
    .onConflictDoNothing();
};

/**
 * Resolves the item, if it is still pending: a user who linked a product
 * meanwhile wins. The AI's measure fills in only an item without one.
 */
const link = async (
  tx: Executor,
  tenantId: string,
  item: PendingItem,
  productId: string,
  answer: AiAnswer | null,
): Promise<boolean> => {
  const fill =
    answer !== null && item.quantity === null && answer.quantity !== null;
  const [row] = await tx
    .update(listItems)
    .set({
      productId,
      resolution: "resolved",
      ...(fill && { quantity: answer.quantity, unitCode: answer.unitCode }),
      ...(answer !== null && { aiAttempts: sql`${listItems.aiAttempts} + 1` }),
      updatedAt: sql`now()`,
    })
    .where(and(eq(listItems.id, item.id), eq(listItems.resolution, "pending")))
    .returning({ quantity: listItems.quantity, unitCode: listItems.unitCode });
  if (!row) return false;

  await recordUse(tx, tenantId, productId, {
    quantity: row.quantity,
    unitCode: row.unitCode as UnitCode | null,
  });
  return true;
};

/**
 * Marks still pending items `failed`, spending `attempts` of their retries;
 * true when any changed.
 */
const markFailed = async (
  tx: Executor,
  ids: string[],
  attempts: number,
): Promise<boolean> => {
  if (ids.length === 0) return false;
  const rows = await tx
    .update(listItems)
    .set({
      resolution: "failed",
      aiAttempts: sql`least(${listItems.aiAttempts} + ${sql.raw(String(attempts))}, ${sql.raw(String(MAX_AI_ATTEMPTS))})`,
      updatedAt: sql`now()`,
    })
    .where(and(inArray(listItems.id, ids), eq(listItems.resolution, "pending")))
    .returning({ id: listItems.id });
  return rows.length > 0;
};
