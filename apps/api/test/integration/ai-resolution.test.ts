import { MAX_AI_ATTEMPTS, normalizeText, type ListItem } from "@pantry/shared";
import { eq, sql } from "drizzle-orm";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";

import { aiUsage } from "../../src/db/schema/ai-usage.js";
import { listItems } from "../../src/db/schema/list-items.js";
import { productAliases } from "../../src/db/schema/product-aliases.js";
import { products } from "../../src/db/schema/products.js";
import {
  createRecordingEventBus,
  type RecordingEventBus,
} from "../../src/realtime/events.js";
import type {
  AiAnswer,
  AiRequestItem,
  ItemResolver,
} from "../../src/services/ai/types.js";
import {
  createItems,
  updateItem,
} from "../../src/services/items/items.service.js";
import {
  createResolutionQueue,
  type ResolutionQueue,
} from "../../src/services/items/resolution-queue.js";
import { createList } from "../../src/services/lists/lists.service.js";
import {
  createHarness,
  MAIN_TENANT_ID,
  makeUser,
  silentLogger,
  type Harness,
} from "../helpers/harness.js";

type Answerer = (item: AiRequestItem) => AiAnswer | undefined;

/** A resolver that records its batches and answers through `answer`. */
const fakeResolver = () => {
  const batches: AiRequestItem[][] = [];
  const state: { answer: Answerer | null; before?: () => Promise<void> } = {
    answer: null,
  };
  const resolver: ItemResolver = {
    resolve: async (items) => {
      batches.push([...items]);
      await state.before?.();
      if (!state.answer) return null;
      const answers = new Map<string, AiAnswer>();
      for (const item of items) {
        const answer = state.answer(item);
        if (answer) answers.set(item.ref, answer);
      }
      return answers;
    },
  };
  return { resolver, batches, state };
};

describe("ai resolution", () => {
  let harness: Harness;
  let events: RecordingEventBus;
  let fake: ReturnType<typeof fakeResolver>;
  let queue: ResolutionQueue;
  let owner: string;
  let listId: string;

  const deps = () => ({ db: harness.db, events, resolution: queue });
  const mutation = () => ({ mutationId: crypto.randomUUID() });

  const startQueue = (maxPerTenantPerDay?: number): void => {
    queue = createResolutionQueue({
      deps: { db: harness.db, events },
      resolver: fake.resolver,
      logger: silentLogger(),
      // Long: idle() drains at once, and the tests decide when.
      debounceMs: 60_000,
      ...(maxPerTenantPerDay !== undefined && { maxPerTenantPerDay }),
    });
  };

  const add = async (...texts: string[]): Promise<ListItem[]> =>
    createItems(deps(), owner, {
      ...mutation(),
      listId,
      items: texts.map((rawText) => ({ id: crypto.randomUUID(), rawText })),
    });

  const itemRow = async (id: string) => {
    const [row] = await harness.db
      .select()
      .from(listItems)
      .where(eq(listItems.id, id));
    return row;
  };

  const makeProduct = async (name: string): Promise<string> => {
    const id = crypto.randomUUID();
    await harness.db.insert(products).values({
      id,
      tenantId: MAIN_TENANT_ID,
      name,
      normalizedName: normalizeText(name),
      categoryCode: "dairy",
      origin: "user",
    });
    return id;
  };

  const biscuits: Answerer = () => ({
    productId: null,
    name: "Biscotti",
    categoryCode: "breakfast",
    quantity: 2,
    unitCode: "pc",
  });

  beforeAll(async () => {
    harness = await createHarness();
  });

  afterAll(async () => {
    await harness.close();
  });

  beforeEach(async () => {
    await harness.reset();
    events = createRecordingEventBus();
    fake = fakeResolver();
    startQueue();
    owner = await makeUser(harness, MAIN_TENANT_ID);
    listId = crypto.randomUUID();
    await createList({ db: harness.db, events }, owner, {
      ...mutation(),
      id: listId,
      name: "Spesa",
    });
    events.reset();
  });

  afterEach(async () => {
    await queue.stop();
  });

  it("answers pending, then resolves with a new ai product and alias", async () => {
    fake.state.answer = biscuits;

    const [created] = await add("confezioni di biscotti");
    expect(created?.resolution).toBe("pending");

    await queue.idle();

    const row = await itemRow(created!.id);
    expect(row).toMatchObject({ resolution: "resolved", aiAttempts: 1 });
    const [product] = await harness.db
      .select()
      .from(products)
      .where(eq(products.id, row!.productId!));
    expect(product).toMatchObject({
      name: "Biscotti",
      categoryCode: "breakfast",
      origin: "ai",
      useCount: 1,
    });
    const [alias] = await harness.db.select().from(productAliases);
    expect(alias).toMatchObject({
      normalizedText: "confezioni di biscotti",
      productId: product!.id,
      source: "ai",
    });

    const upserted = events.events.filter((e) => e.type === "item.upserted");
    expect(upserted.at(-1)).toMatchObject({
      item: {
        id: created!.id,
        resolution: "resolved",
        product: { name: "Biscotti", categoryCode: "breakfast" },
      },
    });
    expect(events.events).toContainEqual({
      type: "product.upserted",
      tenantId: MAIN_TENANT_ID,
      productIds: [product!.id],
    });
  });

  it("keeps the parser's measure and fills in a missing one", async () => {
    fake.state.answer = biscuits;

    const created = await add("biscotti 5 pz", "biscotti");
    const withMeasure = created.find((i) => i.rawText === "biscotti 5 pz");
    const without = created.find((i) => i.rawText === "biscotti");
    await queue.idle();

    expect(await itemRow(withMeasure!.id)).toMatchObject({
      quantity: 5,
      unitCode: "pc",
    });
    expect(await itemRow(without!.id)).toMatchObject({
      quantity: 2,
      unitCode: "pc",
    });
  });

  it("passes the candidates and links the one picked", async () => {
    const milk = await makeProduct("Latte parzialmente scremato");
    await makeProduct("Latte intero");
    fake.state.answer = (item) => ({
      productId: item.candidates.find((c) => c.name.includes("scremato"))!.id,
      name: "Latte parzialmente scremato",
      categoryCode: "dairy",
      quantity: null,
      unitCode: null,
    });

    const [item] = await add("latte parz scremato");
    await queue.idle();

    expect(fake.batches[0]?.[0]?.candidates.map((c) => c.name)).toContain(
      "Latte parzialmente scremato",
    );
    expect(await itemRow(item!.id)).toMatchObject({
      productId: milk,
      resolution: "resolved",
    });
  });

  it("leads a new name the catalog already has to that product", async () => {
    const existing = await makeProduct("Biscotti");
    fake.state.answer = biscuits;

    const [item] = await add("pacco biscottini");
    await queue.idle();

    expect((await itemRow(item!.id))?.productId).toBe(existing);
    const [product] = await harness.db
      .select()
      .from(products)
      .where(eq(products.id, existing));
    expect(product?.categoryCode).toBe("dairy"); // left as the tenant filed it
  });

  it("resolves the items of one flush in a single call", async () => {
    fake.state.answer = biscuits;

    await add("primo", "secondo", "terzo");
    await add("quarto");
    await queue.idle();

    expect(fake.batches).toHaveLength(1);
    expect(fake.batches[0]?.map((item) => item.text).sort()).toEqual([
      "primo",
      "quarto",
      "secondo",
      "terzo",
    ]);
  });

  it("marks failed the items without a valid answer, spending an attempt", async () => {
    fake.state.answer = (item) =>
      item.text === "biscotti" ? biscuits(item) : undefined;

    const [good, bad] = await add("biscotti", "xyzzy");
    await queue.idle();

    expect(await itemRow(good!.id)).toMatchObject({ resolution: "resolved" });
    expect(await itemRow(bad!.id)).toMatchObject({
      resolution: "failed",
      aiAttempts: 1,
      productId: null,
    });
  });

  it("marks everything failed when no provider answers", async () => {
    const [item] = await add("biscotti");
    await queue.idle();

    expect(await itemRow(item!.id)).toMatchObject({
      resolution: "failed",
      aiAttempts: 1,
    });
    expect(events.events.at(-1)).toMatchObject({
      type: "item.upserted",
      item: { id: item!.id, resolution: "failed" },
    });
  });

  it("lets a correction made meanwhile win", async () => {
    const milk = await makeProduct("Latte");
    fake.state.answer = biscuits;
    let itemId = "";
    fake.state.before = async () => {
      await updateItem(deps(), owner, {
        ...mutation(),
        listId,
        itemId,
        product: { productId: milk },
      });
    };

    const [item] = await add("qualcosa");
    itemId = item!.id;
    await queue.idle();

    expect(await itemRow(itemId)).toMatchObject({
      productId: milk,
      resolution: "manual",
    });
    const aliases = await harness.db.select().from(productAliases);
    expect(aliases).toEqual([
      expect.objectContaining({ productId: milk, source: "user_correction" }),
    ]);
  });

  it("skips the call for a text learned while it waited", async () => {
    const milk = await makeProduct("Latte");
    fake.state.answer = biscuits;

    const [first] = await add("lattuccio");
    const [second] = await add("lattuccio");
    // Not yet drained: teach the text before the queue runs.
    await harness.db.insert(productAliases).values({
      tenantId: MAIN_TENANT_ID,
      normalizedText: "lattuccio",
      productId: milk,
      source: "user_correction",
    });
    await queue.idle();

    expect(fake.batches).toHaveLength(0);
    for (const item of [first, second]) {
      expect(await itemRow(item!.id)).toMatchObject({
        productId: milk,
        resolution: "resolved",
        aiAttempts: 0,
      });
    }
  });

  it("fails without a call past the daily quota, keeping the attempts", async () => {
    await queue.stop();
    startQueue(2);
    fake.state.answer = biscuits;

    await add("uno", "due");
    await queue.idle();
    const [third] = await add("tre");
    await queue.idle();

    expect(fake.batches).toHaveLength(1);
    expect(await itemRow(third!.id)).toMatchObject({
      resolution: "failed",
      aiAttempts: 0,
    });
    const [usage] = await harness.db.select().from(aiUsage);
    expect(usage?.count).toBe(2);
  });

  it("does not send a text with nothing to read, nor retry it", async () => {
    const [item] = await add("!!!");
    await queue.idle();

    expect(fake.batches).toHaveLength(0);
    expect(await itemRow(item!.id)).toMatchObject({
      resolution: "failed",
      aiAttempts: MAX_AI_ATTEMPTS,
    });
  });

  it("requeues what a restart left pending", async () => {
    const [item] = await createItems(
      {
        db: harness.db,
        events,
        resolution: { ...queue, enqueue: () => undefined },
      },
      owner,
      {
        ...mutation(),
        listId,
        items: [{ id: crypto.randomUUID(), rawText: "biscotti" }],
      },
    );
    expect((await itemRow(item!.id))?.resolution).toBe("pending");
    fake.state.answer = biscuits;

    expect(await queue.requeuePending()).toBe(1);
    await queue.idle();

    expect((await itemRow(item!.id))?.resolution).toBe("resolved");
  });

  it("retries recent failed items with attempts left", async () => {
    const [recent, spent, old] = await add("uno", "due", "tre");
    await queue.idle(); // no answer: all failed, one attempt each
    await harness.db
      .update(listItems)
      .set({ aiAttempts: MAX_AI_ATTEMPTS })
      .where(eq(listItems.id, spent!.id));
    await harness.db
      .update(listItems)
      .set({ createdAt: sql`now() - interval '2 days'` })
      .where(eq(listItems.id, old!.id));
    fake.state.answer = biscuits;
    events.reset();

    expect(await queue.retryFailed()).toBe(1);
    expect(events.events[0]).toMatchObject({
      type: "item.upserted",
      item: { id: recent!.id, resolution: "pending" },
    });
    await queue.idle();

    expect(await itemRow(recent!.id)).toMatchObject({
      resolution: "resolved",
      aiAttempts: 2,
    });
    expect((await itemRow(spent!.id))?.resolution).toBe("failed");
    expect((await itemRow(old!.id))?.resolution).toBe("failed");
  });

  it("marks failed at once when the AI is off", async () => {
    const [item] = await createItems({ db: harness.db, events }, owner, {
      ...mutation(),
      listId,
      items: [{ id: crypto.randomUUID(), rawText: "biscotti" }],
    });
    expect(item?.resolution).toBe("failed");
  });
});
