import {
  Categories,
  parseItemText,
  Permission,
  serializeDates,
  type CategoryCode,
  type CreateItemsInput,
  type DeleteItemInput,
  type ItemResolution,
  type ListItem,
  type NewItem,
  type UnitCode,
  type UpdateItemInput,
} from "@pantry/shared";
import { TRPCError } from "@trpc/server";
import { and, asc, eq, inArray, sql, type SQL } from "drizzle-orm";

import type { Database, Executor } from "../../db/client.js";
import { categories } from "../../db/schema/catalog.js";
import { listItems } from "../../db/schema/list-items.js";
import { products } from "../../db/schema/products.js";
import type { EventBus } from "../../realtime/events.js";
import { lockList, requireListPermission } from "../lists/membership.js";
import { claimMutation } from "../lists/mutations.js";
import { learnAlias, productOfLink } from "./learning.js";
import type { ResolutionQueue } from "./resolution-queue.js";
import { resolveItemText } from "./resolve.js";

export interface ItemDeps {
  db: Database;
  events: EventBus;
  /** The AI step; without it a text nothing matches is `failed` at once. */
  resolution?: ResolutionQueue | null;
}

/**
 * The items of a list as shown: unchecked first, then by category in aisle
 * order, items without a product under "other", then by name.
 */
export const getItems = async (
  deps: ItemDeps,
  userId: string,
  listId: string,
): Promise<ListItem[]> => readItems(deps, userId, listId);

/**
 * Adds one item per entry. A picked suggestion arrives with its product; any
 * other text goes through the resolution, and when nothing in the catalog
 * matches it stays `pending` for the AI, after the answer, or `failed` when
 * the AI is off. Quantity and unit are the client's when sent, else
 * those the shared parser finds in the text.
 */
export const createItems = async (
  deps: ItemDeps,
  userId: string,
  input: CreateItemsInput,
): Promise<ListItem[]> => {
  const ids = input.items.map((item) => item.id);

  const outcome = await deps.db.transaction(async (tx) => {
    if (!(await claimMutation(tx, input.mutationId, userId))) return null;

    const { tenantId } = await lockList(tx, input.listId);
    await requireListPermission(
      tx,
      input.listId,
      userId,
      Permission.Read | Permission.Write,
    );

    const inserted: string[] = [];
    const pending: string[] = [];
    const used = new Set<string>();
    const aiOn = Boolean(deps.resolution);
    for (const item of input.items) {
      const outcome = await insertItem(
        tx,
        tenantId,
        input.listId,
        userId,
        item,
        aiOn,
      );
      if (outcome === false) continue;
      inserted.push(item.id);
      if (outcome.productId) used.add(outcome.productId);
      if (outcome.resolution === "pending") pending.push(item.id);
    }
    return { created: inserted, pending, tenantId, productIds: [...used] };
  });

  if (outcome && outcome.pending.length > 0) {
    deps.resolution?.enqueue(outcome.tenantId, outcome.pending);
  }

  const items = await readItems(
    deps,
    userId,
    input.listId,
    inArray(listItems.id, ids),
  );
  if (outcome) {
    publishUpserted(
      deps,
      items.filter((item) => outcome.created.includes(item.id)),
    );
    publishProducts(deps, outcome.tenantId, outcome.productIds);
  }
  return items;
};

/**
 * Writes the fields present, last write wins. An item that no longer exists
 * (deleted meanwhile, or gone with a shopping session) is a silent no-op:
 * the result is null and nothing is published.
 *
 * Linking another product is a correction: the item becomes `manual`, and its
 * text learns the product as a `user_correction` alias for the whole tenant.
 */
export const updateItem = async (
  deps: ItemDeps,
  userId: string,
  input: UpdateItemInput,
): Promise<ListItem | null> => {
  const updated = await deps.db.transaction(async (tx) => {
    if (!(await claimMutation(tx, input.mutationId, userId))) return null;

    const { tenantId } = await lockList(tx, input.listId);
    await requireListPermission(
      tx,
      input.listId,
      userId,
      Permission.Read | Permission.Write,
    );

    const where = and(
      eq(listItems.id, input.itemId),
      eq(listItems.listId, input.listId),
    );
    const [current] = await tx
      .select({ rawText: listItems.rawText })
      .from(listItems)
      .where(where)
      .limit(1);
    if (!current) return null;

    const linkedId = input.product
      ? await productOfLink(tx, tenantId, userId, input.product)
      : null;

    const [row] = await tx
      .update(listItems)
      .set({
        ...(input.quantity !== undefined && {
          quantity: input.quantity,
          unitCode: input.unitCode ?? null,
        }),
        ...(input.note !== undefined && { note: input.note }),
        ...(linkedId && { productId: linkedId, resolution: "manual" as const }),
        updatedAt: sql`now()`,
      })
      .where(where)
      .returning({
        productId: listItems.productId,
        quantity: listItems.quantity,
        unitCode: listItems.unitCode,
      });
    if (!row) return null;

    const measure = {
      quantity: row.quantity,
      unitCode: row.unitCode as UnitCode | null,
    };
    if (linkedId) {
      await learnAlias(tx, tenantId, current.rawText, linkedId);
      await recordUse(tx, tenantId, linkedId, measure);
      return { tenantId, productIds: [linkedId] };
    }
    if (row.productId && input.quantity != null) {
      await recordMeasure(tx, tenantId, row.productId, measure);
      return { tenantId, productIds: [row.productId] };
    }
    return { tenantId, productIds: [] };
  });

  const [item] = await readItems(
    deps,
    userId,
    input.listId,
    eq(listItems.id, input.itemId),
  );
  if (updated && item) publishUpserted(deps, [item]);
  if (updated) publishProducts(deps, updated.tenantId, updated.productIds);
  return item ?? null;
};

/** Deleting an item that no longer exists is a silent no-op. */
export const deleteItem = async (
  deps: ItemDeps,
  userId: string,
  input: DeleteItemInput,
): Promise<void> => {
  const deleted = await deps.db.transaction(async (tx) => {
    if (!(await claimMutation(tx, input.mutationId, userId))) return false;

    await lockList(tx, input.listId);
    await requireListPermission(
      tx,
      input.listId,
      userId,
      Permission.Read | Permission.Write,
    );

    const gone = await tx
      .delete(listItems)
      .where(
        and(eq(listItems.id, input.itemId), eq(listItems.listId, input.listId)),
      )
      .returning({ id: listItems.id });
    return gone.length > 0;
  });

  if (deleted) {
    deps.events.publish({
      type: "item.deleted",
      listId: input.listId,
      itemId: input.itemId,
    });
  }
};

/**
 * Inserts one item and returns how it was resolved; false when the id is
 * already an item of this list (sent twice in the same batch, or by a replay
 * under another mutation id).
 */
const insertItem = async (
  tx: Executor,
  tenantId: string,
  listId: string,
  userId: string,
  item: NewItem,
  aiOn: boolean,
): Promise<
  { productId: string | null; resolution: ItemResolution } | false
> => {
  const measure = measureOf(item);
  const { productId, resolution } = await productOf(tx, tenantId, item, aiOn);

  const inserted = await tx
    .insert(listItems)
    .values({
      id: item.id,
      tenantId,
      listId,
      rawText: item.rawText,
      productId,
      quantity: measure.quantity,
      unitCode: measure.unitCode,
      note: item.note ?? null,
      resolution,
      createdBy: userId,
    })
    .onConflictDoNothing({ target: listItems.id })
    .returning({ id: listItems.id });

  if (inserted.length === 0) {
    const [existing] = await tx
      .select({ listId: listItems.listId })
      .from(listItems)
      .where(eq(listItems.id, item.id))
      .limit(1);
    if (existing?.listId === listId) return false;
    throw new TRPCError({ code: "CONFLICT", message: "Item id taken." });
  }

  if (productId) {
    await recordUse(tx, tenantId, productId, measure);
  }
  return { productId, resolution };
};

export type Measure = { quantity: number | null; unitCode: UnitCode | null };

/** The client's quantity and unit when it sent them, else the parser's. */
const measureOf = (item: NewItem): Measure => {
  if (item.quantity !== undefined) {
    return { quantity: item.quantity, unitCode: item.unitCode ?? null };
  }
  const parsed = parseItemText(item.rawText);
  return {
    quantity: parsed.quantity ?? null,
    unitCode: parsed.unitCode ?? null,
  };
};

const productOf = async (
  tx: Executor,
  tenantId: string,
  item: NewItem,
  aiOn: boolean,
): Promise<{ productId: string | null; resolution: ItemResolution }> => {
  if (item.productId) {
    const [product] = await tx
      .select({ id: products.id })
      .from(products)
      .where(
        and(eq(products.id, item.productId), eq(products.tenantId, tenantId)),
      )
      .limit(1);
    if (!product) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Product not existing.",
      });
    }
    return { productId: product.id, resolution: "resolved" };
  }

  const resolution = await resolveItemText(tx, tenantId, item.rawText);
  return resolution.status === "resolved"
    ? { productId: resolution.productId, resolution: "resolved" }
    : { productId: null, resolution: aiOn ? "pending" : "failed" };
};

/**
 * A new item of the product: it counts for the ranking of the suggestions,
 * and its measure, when it has one, becomes the one proposed next time.
 */
export const recordUse = async (
  tx: Executor,
  tenantId: string,
  productId: string,
  measure: Measure,
): Promise<void> => {
  await tx
    .update(products)
    .set({
      useCount: sql`${products.useCount} + 1`,
      lastUsedAt: sql`now()`,
      ...(measure.quantity !== null && {
        lastQuantity: measure.quantity,
        lastUnitCode: measure.unitCode,
      }),
      updatedAt: sql`now()`,
    })
    .where(and(eq(products.id, productId), eq(products.tenantId, tenantId)));
};

/** A corrected measure becomes the one proposed next time. */
const recordMeasure = async (
  tx: Executor,
  tenantId: string,
  productId: string,
  measure: Measure,
): Promise<void> => {
  await tx
    .update(products)
    .set({
      lastQuantity: measure.quantity,
      lastUnitCode: measure.unitCode,
      updatedAt: sql`now()`,
    })
    .where(and(eq(products.id, productId), eq(products.tenantId, tenantId)));
};

const OTHER_SORT_ORDER =
  Categories.find((category) => category.code === "other")?.sortOrder ?? 0;

export const selectItems = async (
  db: Executor,
  where: SQL | undefined,
): Promise<ListItem[]> => {
  const rows = await db
    .select({
      id: listItems.id,
      listId: listItems.listId,
      rawText: listItems.rawText,
      productId: products.id,
      productName: products.name,
      categoryCode: products.categoryCode,
      quantity: listItems.quantity,
      unitCode: listItems.unitCode,
      note: listItems.note,
      resolution: listItems.resolution,
      checkedAt: listItems.checkedAt,
      checkedBy: listItems.checkedBy,
      createdBy: listItems.createdBy,
      createdAt: listItems.createdAt,
      updatedAt: listItems.updatedAt,
    })
    .from(listItems)
    .leftJoin(
      products,
      and(
        eq(products.id, listItems.productId),
        eq(products.tenantId, listItems.tenantId),
      ),
    )
    .leftJoin(categories, eq(categories.code, products.categoryCode))
    .where(where)
    .orderBy(
      sql`${listItems.checkedAt} IS NOT NULL`,
      sql`coalesce(${categories.sortOrder}, ${OTHER_SORT_ORDER})`,
      sql`lower(coalesce(${products.name}, ${listItems.rawText}))`,
      asc(listItems.createdAt),
      asc(listItems.id),
    );

  return rows.map(
    ({ productId, productName, categoryCode, ...item }) =>
      serializeDates({
        ...item,
        unitCode: item.unitCode as UnitCode | null,
        product:
          productId && productName !== null
            ? {
                id: productId,
                name: productName,
                categoryCode: categoryCode as CategoryCode | null,
              }
            : null,
      }) as ListItem,
  );
};

/**
 * Items of a list, for its readers only: a replayed mutation answers with the
 * stored items, and must not show them to someone who lost the list since.
 */
const readItems = async (
  deps: ItemDeps,
  userId: string,
  listId: string,
  where?: SQL,
): Promise<ListItem[]> => {
  await requireListPermission(deps.db, listId, userId, Permission.Read);
  return selectItems(deps.db, and(eq(listItems.listId, listId), where));
};

/** Republishes every item of the product, after a change they show. */
export const publishItemsOfProduct = async (
  deps: ItemDeps,
  productId: string,
): Promise<void> => {
  publishUpserted(
    deps,
    await selectItems(deps.db, eq(listItems.productId, productId)),
  );
};

/**
 * Tells the tenant's devices that these products changed, so that their
 * catalog, and the suggestions from it, catch up.
 */
export const publishProducts = (
  deps: ItemDeps,
  tenantId: string,
  productIds: readonly string[],
): void => {
  if (productIds.length === 0) return;
  deps.events.publish({
    type: "product.upserted",
    tenantId,
    productIds: [...productIds],
  });
};

export const publishUpserted = (deps: ItemDeps, items: ListItem[]): void => {
  for (const item of items) {
    deps.events.publish({ type: "item.upserted", listId: item.listId, item });
  }
};
