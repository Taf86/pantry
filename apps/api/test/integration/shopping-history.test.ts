import {
  recentSessionDetailSchema,
  recentSessionSchema,
  Role,
  type NewItem,
} from "@pantry/shared";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { listMembers } from "../../src/db/schema/list-members.js";
import { shoppingSessions } from "../../src/db/schema/shopping-sessions.js";
import { tenants } from "../../src/db/schema/tenants.js";
import { nullEventBus } from "../../src/realtime/events.js";
import { deleteUser } from "../../src/services/admin/admin.service.js";
import {
  createItems,
  updateItem,
} from "../../src/services/items/items.service.js";
import {
  createList,
  deleteList,
  removeMember,
  updateList,
} from "../../src/services/lists/lists.service.js";
import {
  recentSessions,
  sessionPurchases,
} from "../../src/services/shopping/purchases.js";
import {
  claimLists,
  endSession,
  setItemChecked,
} from "../../src/services/shopping/shopping.service.js";
import {
  createHarness,
  MAIN_TENANT_ID,
  makeUser,
  OTHER_TENANT_ID,
  type Harness,
} from "../helpers/harness.js";

describe("shopping history", () => {
  let harness: Harness;
  let davide: string;
  let beatrice: string;
  /** Davide's list, that Beatrice may shop. */
  let shared: string;
  /** Beatrice's own. */
  let own: string;

  const deps = () => ({ db: harness.db, events: nullEventBus });
  const mutation = () => ({ mutationId: crypto.randomUUID() });

  const newList = async (userId: string, name: string): Promise<string> => {
    const id = crypto.randomUUID();
    await createList(deps(), userId, { ...mutation(), id, name });
    return id;
  };

  const join = async (listId: string, userId: string, permissions: number) => {
    await harness.db.insert(listMembers).values({
      listId,
      userId,
      tenantId: MAIN_TENANT_ID,
      permissions,
    });
  };

  const add = async (
    userId: string,
    listId: string,
    rawText: string,
    more: Partial<NewItem> = {},
  ): Promise<string> => {
    const id = crypto.randomUUID();
    await createItems(deps(), userId, {
      ...mutation(),
      listId,
      items: [{ id, rawText, ...more }],
    });
    return id;
  };

  const claim = async (userId: string, listId: string): Promise<string> => {
    const [result] = await claimLists(deps(), userId, { listIds: [listId] });
    if (!result) throw new Error("no claim result");
    return result.session.id;
  };

  const check = (
    userId: string,
    listId: string,
    sessionId: string,
    itemId: string,
  ) =>
    setItemChecked(
      deps(),
      userId,
      { ...mutation(), listId, itemId, sessionId },
      true,
    );

  const end = (userId: string, sessionId: string) =>
    endSession(deps(), userId, { ...mutation(), sessionId });

  /** A whole trip on one list, buying one new item. */
  const buy = async (
    userId: string,
    listId: string,
    owner: string,
    text = "pane",
  ): Promise<string> => {
    const itemId = await add(owner, listId, text);
    const sessionId = await claim(userId, listId);
    await check(userId, listId, sessionId, itemId);
    await end(userId, sessionId);
    return sessionId;
  };

  const seenBy = async (userId: string): Promise<string[]> =>
    (await recentSessions(deps(), userId)).map((session) => session.id);

  const open = (userId: string, sessionId: string) =>
    sessionPurchases(deps(), userId, { sessionId });

  const expectHidden = async (userId: string, sessionId: string) => {
    expect(await seenBy(userId)).not.toContain(sessionId);
    await expect(open(userId, sessionId)).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: "No such session.",
    });
  };

  beforeAll(async () => {
    harness = await createHarness();
  });

  afterAll(async () => {
    await harness.close();
  });

  beforeEach(async () => {
    await harness.reset();
    davide = await makeUser(harness, MAIN_TENANT_ID, { displayName: "Davide" });
    beatrice = await makeUser(harness, MAIN_TENANT_ID, {
      displayName: "Beatrice",
    });
    shared = await newList(davide, "ListaDavide");
    own = await newList(beatrice, "ListaBeatrice");
    await join(shared, beatrice, Role.Shopper);
  });

  it("shows each reader the sessions of their lists only", async () => {
    const onShared = await buy(beatrice, shared, davide, "pane");
    const onOwn = await buy(beatrice, own, beatrice, "latte");

    // Latest first.
    expect(await seenBy(beatrice)).toEqual([onOwn, onShared]);
    expect(await seenBy(davide)).toEqual([onShared]);
    expect((await open(beatrice, onOwn)).items).toMatchObject([
      { name: "latte" },
    ]);
    expect((await open(davide, onShared)).items).toMatchObject([
      { name: "pane" },
    ]);
    await expectHidden(davide, onOwn);
  });

  it("says who bought, where, when and how much", async () => {
    const sessionId = await buy(beatrice, shared, davide);

    const [summary] = await recentSessions(deps(), davide);
    const detail = await open(davide, sessionId);

    expect(summary).toMatchObject({
      id: sessionId,
      listId: shared,
      listName: "ListaDavide",
      userId: beatrice,
      userDisplayName: "Beatrice",
      itemCount: 1,
    });
    expect(recentSessionSchema.parse(summary)).toEqual(summary);
    expect(recentSessionDetailSchema.strict().parse(detail)).toEqual(detail);
    expect(new Date(detail.endedAt).toISOString()).toBe(detail.endedAt);
  });

  it("counts the items, and gives them in aisle order", async () => {
    const texts = ["zucchine", "Burro", "acqua", "boh"];
    const ids: string[] = [];
    for (const text of texts) ids.push(await add(davide, shared, text));
    const file = (
      at: number,
      name: string,
      categoryCode: "produce" | "dairy",
    ) =>
      updateItem(deps(), davide, {
        ...mutation(),
        listId: shared,
        itemId: ids[at] ?? "",
        product: { name, categoryCode },
      });
    await file(0, "Zucchine", "produce");
    await file(1, "Burro", "dairy");
    const sessionId = await claim(beatrice, shared);
    for (const id of ids) await check(beatrice, shared, sessionId, id);
    await end(beatrice, sessionId);

    const [summary] = await recentSessions(deps(), davide);
    const { items } = await open(davide, sessionId);

    expect(summary?.itemCount).toBe(4);
    expect(items.map((item) => [item.name, item.categoryCode])).toEqual([
      ["Zucchine", "produce"],
      ["Burro", "dairy"],
      ["acqua", null],
      ["boh", null],
    ]);
  });

  it("lets a mere viewer read", async () => {
    const viewer = await makeUser(harness, MAIN_TENANT_ID);
    await join(shared, viewer, Role.Viewer);
    const sessionId = await buy(beatrice, shared, davide);

    expect(await seenBy(viewer)).toEqual([sessionId]);
    expect((await open(viewer, sessionId)).items).toHaveLength(1);
  });

  it("shows a new member what was bought before", async () => {
    const sessionId = await buy(beatrice, shared, davide);
    const late = await makeUser(harness, MAIN_TENANT_ID);
    await expectHidden(late, sessionId);

    await join(shared, late, Role.Viewer);

    expect(await seenBy(late)).toEqual([sessionId]);
  });

  it("hides it from a member removed, the shopper included", async () => {
    const sessionId = await buy(beatrice, shared, davide);

    await removeMember(deps(), davide, {
      ...mutation(),
      listId: shared,
      userId: beatrice,
    });

    await expectHidden(beatrice, sessionId);
    expect(await seenBy(davide)).toEqual([sessionId]);
  });

  it("hides it from outsiders, of any tenant", async () => {
    await harness.db
      .insert(tenants)
      .values({ id: OTHER_TENANT_ID, name: "Other", main: false });
    const sessionId = await buy(beatrice, shared, davide);

    await expectHidden(await makeUser(harness, MAIN_TENANT_ID), sessionId);
    await expectHidden(await makeUser(harness, OTHER_TENANT_ID), sessionId);
  });

  it("does not know an unknown session", async () => {
    await expectHidden(davide, crypto.randomUUID());
  });

  it("waits for the session to end", async () => {
    const itemId = await add(davide, shared, "pane");
    const sessionId = await claim(beatrice, shared);
    await check(beatrice, shared, sessionId, itemId);
    await expectHidden(beatrice, sessionId);

    await end(beatrice, sessionId);

    expect(await seenBy(beatrice)).toEqual([sessionId]);
  });

  it("shows an ended list while others are still being shopped", async () => {
    await claim(beatrice, own);
    const sessionId = await buy(beatrice, shared, davide);

    expect(await seenBy(beatrice)).toEqual([sessionId]);
    expect(await seenBy(davide)).toEqual([sessionId]);
  });

  it("leaves out a session that bought nothing, until a late check", async () => {
    const itemId = await add(davide, shared, "pane");
    const sessionId = await claim(beatrice, shared);
    await end(beatrice, sessionId);
    await expectHidden(davide, sessionId);

    await check(beatrice, shared, sessionId, itemId);

    expect((await open(davide, sessionId)).items).toMatchObject([
      { name: "pane" },
    ]);
  });

  it("keeps two trips on the same list apart", async () => {
    const first = await buy(beatrice, shared, davide, "pane");
    const second = await buy(beatrice, shared, davide, "latte");

    expect(await seenBy(davide)).toEqual([second, first]);
    expect((await open(davide, first)).items).toMatchObject([{ name: "pane" }]);
  });

  it("orders by the end, not by the start", async () => {
    const early = await buy(beatrice, shared, davide);
    const late = await buy(beatrice, own, beatrice);
    await harness.db
      .update(shoppingSessions)
      .set({ endedAt: new Date(Date.now() + 60_000) })
      .where(eq(shoppingSessions.id, early));

    expect(await seenBy(beatrice)).toEqual([early, late]);
  });

  it("follows the list's name", async () => {
    const sessionId = await buy(beatrice, shared, davide);

    await updateList(deps(), davide, {
      ...mutation(),
      listId: shared,
      name: "Casa",
    });

    expect((await open(beatrice, sessionId)).listName).toBe("Casa");
  });

  it("goes with its list, or its shopper's account", async () => {
    const admin = await makeUser(harness, MAIN_TENANT_ID, { role: "admin" });
    const byDavide = await buy(davide, shared, davide);
    const byBeatrice = await buy(beatrice, shared, davide);

    await deleteUser(deps(), admin, beatrice);
    await expectHidden(davide, byBeatrice);
    expect(await seenBy(davide)).toEqual([byDavide]);

    await deleteList(deps(), davide, { ...mutation(), listId: shared });
    await expectHidden(davide, byDavide);
  });
});
