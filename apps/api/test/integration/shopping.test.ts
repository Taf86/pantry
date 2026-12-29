import {
  Role,
  SHOPPING_SESSION_IDLE_HOURS,
  SHOPPING_SESSION_RETENTION_DAYS,
  type ClaimResult,
  type ListItem,
} from "@pantry/shared";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { listItems } from "../../src/db/schema/list-items.js";
import { listMembers } from "../../src/db/schema/list-members.js";
import { purchasedItems } from "../../src/db/schema/purchased-items.js";
import { shoppingSessions } from "../../src/db/schema/shopping-sessions.js";
import {
  createRecordingEventBus,
  type RecordingEventBus,
} from "../../src/realtime/events.js";
import {
  deleteUser,
  setStatus,
} from "../../src/services/admin/admin.service.js";
import { updateProduct } from "../../src/services/catalog/products.service.js";
import {
  createItems,
  deleteItem,
  getItems,
  updateItem,
} from "../../src/services/items/items.service.js";
import {
  createList,
  deleteList,
  getLists,
  removeMember,
  setMember,
} from "../../src/services/lists/lists.service.js";
import {
  activeSession,
  claimLists,
  endSession,
  expireIdleSessions,
  heartbeat,
  interruptSession,
  mySessions,
  setItemChecked,
  sweepEndedSessions,
} from "../../src/services/shopping/shopping.service.js";
import {
  createHarness,
  MAIN_TENANT_ID,
  makeUser,
  type Harness,
} from "../helpers/harness.js";

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

describe("shopping sessions", () => {
  let harness: Harness;
  let events: RecordingEventBus;
  let owner: string;
  let shopper: string;
  let listId: string;

  const deps = () => ({ db: harness.db, events });
  const mutation = () => ({ mutationId: crypto.randomUUID() });

  const newList = async (userId = owner): Promise<string> => {
    const id = crypto.randomUUID();
    await createList(deps(), userId, { ...mutation(), id, name: "Spesa" });
    return id;
  };

  const member = async (
    permissions: number,
    list = listId,
    userId?: string,
  ): Promise<string> => {
    const id = userId ?? (await makeUser(harness, MAIN_TENANT_ID));
    await harness.db.insert(listMembers).values({
      listId: list,
      userId: id,
      tenantId: MAIN_TENANT_ID,
      permissions,
    });
    return id;
  };

  const add = async (rawText: string, list = listId): Promise<ListItem> => {
    const [item] = await createItems(deps(), owner, {
      ...mutation(),
      listId: list,
      items: [{ id: crypto.randomUUID(), rawText }],
    });
    if (!item) throw new Error("no item created");
    return item;
  };

  const claim = async (
    userId: string,
    listIds = [listId],
  ): Promise<ClaimResult[]> => claimLists(deps(), userId, { listIds });

  const claimOne = async (userId: string, list = listId) => {
    const [result] = await claim(userId, [list]);
    if (!result) throw new Error("no claim result");
    return result;
  };

  const check = (
    userId: string,
    sessionId: string,
    itemId: string,
    checked = true,
  ) =>
    setItemChecked(
      deps(),
      userId,
      { ...mutation(), listId, itemId, sessionId },
      checked,
    );

  const itemRow = async (id: string) => {
    const [row] = await harness.db
      .select()
      .from(listItems)
      .where(eq(listItems.id, id));
    return row;
  };

  const sessionRow = async (id: string) => {
    const [row] = await harness.db
      .select()
      .from(shoppingSessions)
      .where(eq(shoppingSessions.id, id));
    return row;
  };

  const purchasesOf = (sessionId: string) =>
    harness.db
      .select()
      .from(purchasedItems)
      .where(eq(purchasedItems.sessionId, sessionId));

  const ageSession = async (id: string, ms: number) => {
    await harness.db
      .update(shoppingSessions)
      .set({ lastSeenAt: new Date(Date.now() - ms) })
      .where(eq(shoppingSessions.id, id));
  };

  beforeAll(async () => {
    harness = await createHarness();
  });

  afterAll(async () => {
    await harness.close();
  });

  beforeEach(async () => {
    await harness.reset();
    events = createRecordingEventBus();
    owner = await makeUser(harness, MAIN_TENANT_ID, { displayName: "Anna" });
    listId = await newList();
    shopper = await member(Role.Shopper);
    events.reset();
  });

  describe("claim", () => {
    it("takes a free list, with a snapshot of its items", async () => {
      const bread = await add("pane");
      events.reset();

      const result = await claimOne(shopper);

      expect(result).toMatchObject({
        listId,
        status: "claimed",
        session: { listId, userId: shopper, endedAt: null, endReason: null },
      });
      expect(result.status !== "held" && result.items.map((i) => i.id)).toEqual(
        [bread.id],
      );
      expect(events.events).toEqual([
        { type: "session.started", listId, session: result.session },
      ]);
    });

    it("gives the holder back their session, from any device", async () => {
      const first = await claimOne(shopper);
      events.reset();

      const again = await claimOne(shopper);

      expect(again).toMatchObject({
        status: "own",
        session: { id: first.session.id },
      });
      expect(events.events).toEqual([]);
    });

    it("tells others who holds the list, without its items", async () => {
      const held = await claimOne(owner);

      const result = await claimOne(shopper);

      expect(result).toEqual({
        listId,
        status: "held",
        session: expect.objectContaining({
          id: held.session.id,
          userId: owner,
          userDisplayName: "Anna",
        }) as unknown,
      });
    });

    it("claims several lists at once, each on its own", async () => {
      const other = await newList();
      await member(Role.Shopper, other, shopper);
      await claimOne(owner, other);

      const results = await claim(shopper, [listId, other]);

      expect(results.map((r) => [r.listId, r.status])).toEqual([
        [listId, "claimed"],
        [other, "held"],
      ]);
    });

    it("claims nothing unless the caller can shop every list", async () => {
      const other = await newList();
      const viewer = await member(Role.Viewer);
      await member(Role.Viewer, other, shopper);

      await expect(claimOne(viewer)).rejects.toThrow(/forbidden/i);
      await expect(claim(shopper, [listId, other])).rejects.toThrow(
        /forbidden/i,
      );
      expect(await activeSession(deps(), owner, listId)).toBeNull();
    });

    it("lets the database refuse a second open session on a list", async () => {
      await claimOne(owner);

      await expect(
        harness.db.insert(shoppingSessions).values({
          id: crypto.randomUUID(),
          tenantId: MAIN_TENANT_ID,
          listId,
          userId: shopper,
        }),
      ).rejects.toThrow();
    });

    it("hands the list out once to concurrent claims", async () => {
      const editor = await member(Role.Editor);

      const results = await Promise.all([
        claimOne(shopper),
        claimOne(editor),
        claimOne(owner),
      ]);

      expect(results.filter((r) => r.status === "claimed")).toHaveLength(1);
      expect(results.filter((r) => r.status === "held")).toHaveLength(2);
    });
  });

  describe("checking items", () => {
    it("puts the item in the cart, and back", async () => {
      const bread = await add("pane");
      const milk = await add("latte");
      const { session } = await claimOne(shopper);
      events.reset();

      const checked = await check(shopper, session.id, bread.id);

      expect(checked).toMatchObject({ id: bread.id, checkedBy: shopper });
      expect(checked?.checkedAt).not.toBeNull();
      expect(events.events).toEqual([
        { type: "item.upserted", listId, item: checked },
      ]);
      // Checked items go last.
      expect((await getItems(deps(), owner, listId)).map((i) => i.id)).toEqual([
        milk.id,
        bread.id,
      ]);

      const unchecked = await check(shopper, session.id, bread.id, false);
      expect(unchecked).toMatchObject({ checkedAt: null, checkedBy: null });
      expect(await itemRow(bread.id)).toMatchObject({
        checkedSessionId: null,
      });
    });

    it("counts as a contact from the holder", async () => {
      const bread = await add("pane");
      const { session } = await claimOne(shopper);
      await ageSession(session.id, HOUR_MS);

      await check(shopper, session.id, bread.id);

      const row = await sessionRow(session.id);
      expect(Date.now() - (row?.lastSeenAt.getTime() ?? 0)).toBeLessThan(
        60_000,
      );
    });

    it("is refused under someone else's session", async () => {
      const bread = await add("pane");
      const { session } = await claimOne(owner);

      await expect(check(shopper, session.id, bread.id)).rejects.toThrow(
        /someone else/i,
      );
      await expect(check(shopper, session.id, bread.id, false)).rejects.toThrow(
        /someone else/i,
      );
    });

    it("deletes the item when the session already ended", async () => {
      const bread = await add("pane");
      const { session } = await claimOne(shopper);
      await interruptSession(deps(), owner, { sessionId: session.id });
      events.reset();

      expect(await check(shopper, session.id, bread.id)).toBeNull();

      expect(await itemRow(bread.id)).toBeUndefined();
      expect(events.events).toEqual([
        { type: "item.deleted", listId, itemId: bread.id },
      ]);
    });

    it("ignores an uncheck when the session already ended", async () => {
      const bread = await add("pane");
      const { session } = await claimOne(shopper);
      await endSession(deps(), shopper, {
        ...mutation(),
        sessionId: session.id,
      });
      events.reset();

      expect(await check(shopper, session.id, bread.id, false)).toBeNull();
      expect(await itemRow(bread.id)).toBeDefined();
      expect(events.events).toEqual([]);
    });

    it("discards silently what the caller may no longer do", async () => {
      const bread = await add("pane");
      const { session } = await claimOne(shopper);
      await harness.db
        .update(listMembers)
        .set({ permissions: Role.Viewer })
        .where(eq(listMembers.userId, shopper));

      expect(await check(shopper, session.id, bread.id)).toBeNull();
      expect(await itemRow(bread.id)).toMatchObject({ checkedAt: null });
    });

    it("discards silently an item gone, or an unknown session", async () => {
      const bread = await add("pane");
      const { session } = await claimOne(shopper);

      expect(await check(shopper, session.id, crypto.randomUUID())).toBeNull();
      expect(await check(shopper, crypto.randomUUID(), bread.id)).toBeNull();
      expect(await itemRow(bread.id)).toMatchObject({ checkedAt: null });
    });

    it("applies a replayed mutation once", async () => {
      const bread = await add("pane");
      const { session } = await claimOne(shopper);
      const input = {
        ...mutation(),
        listId,
        itemId: bread.id,
        sessionId: session.id,
      };

      await setItemChecked(deps(), shopper, input, true);
      await check(shopper, session.id, bread.id, false);
      expect(await setItemChecked(deps(), shopper, input, true)).toBeNull();

      expect(await itemRow(bread.id)).toMatchObject({ checkedAt: null });
    });
  });

  describe("ending", () => {
    it("ends the session and drops the checked items only", async () => {
      const bread = await add("pane");
      const milk = await add("latte");
      const { session } = await claimOne(shopper);
      await check(shopper, session.id, bread.id);
      events.reset();

      await endSession(deps(), shopper, {
        ...mutation(),
        sessionId: session.id,
      });

      expect(await sessionRow(session.id)).toMatchObject({
        endReason: "completed",
        endedBy: shopper,
      });
      expect((await getItems(deps(), owner, listId)).map((i) => i.id)).toEqual([
        milk.id,
      ]);
      expect(events.events).toEqual([
        {
          type: "session.ended",
          listId,
          sessionId: session.id,
          reason: "completed",
          endedBy: shopper,
        },
        { type: "item.deleted", listId, itemId: bread.id },
      ]);
      expect((await claimOne(owner)).status).toBe("claimed");
    });

    it("is a no-op on a session already ended", async () => {
      const { session } = await claimOne(shopper);
      await endSession(deps(), shopper, {
        ...mutation(),
        sessionId: session.id,
      });
      events.reset();

      await endSession(deps(), shopper, {
        ...mutation(),
        sessionId: session.id,
      });
      await endSession(deps(), shopper, {
        ...mutation(),
        sessionId: crypto.randomUUID(),
      });

      expect(events.events).toEqual([]);
    });

    it("is the holder's only", async () => {
      const { session } = await claimOne(shopper);

      await expect(
        endSession(deps(), owner, { ...mutation(), sessionId: session.id }),
      ).rejects.toThrow(/forbidden/i);
    });
  });

  describe("interrupting", () => {
    it("lets a manager end someone's session", async () => {
      const bread = await add("pane");
      const { session } = await claimOne(shopper);
      await check(shopper, session.id, bread.id);
      events.reset();

      const ended = await interruptSession(deps(), owner, {
        sessionId: session.id,
      });

      expect(ended).toMatchObject({
        id: session.id,
        endReason: "interrupted",
        endedBy: owner,
        endedByDisplayName: "Anna",
      });
      expect(await itemRow(bread.id)).toBeUndefined();
      expect(events.events.map((e) => e.type)).toEqual([
        "session.ended",
        "item.deleted",
      ]);
    });

    it("is reserved to managers", async () => {
      const editor = await member(Role.Editor);
      const { session } = await claimOne(shopper);

      await expect(
        interruptSession(deps(), editor, { sessionId: session.id }),
      ).rejects.toThrow(/forbidden/i);
    });

    it("leaves an ended session as it was", async () => {
      const { session } = await claimOne(shopper);
      await endSession(deps(), shopper, {
        ...mutation(),
        sessionId: session.id,
      });
      events.reset();

      const again = await interruptSession(deps(), owner, {
        sessionId: session.id,
      });

      expect(again).toMatchObject({ endReason: "completed" });
      expect(events.events).toEqual([]);
    });
  });

  describe("expiry", () => {
    it("ends sessions idle for too long", async () => {
      const bread = await add("pane");
      const { session } = await claimOne(shopper);
      await check(shopper, session.id, bread.id);
      const other = await newList();
      const fresh = await claimOne(owner, other);
      await ageSession(session.id, (SHOPPING_SESSION_IDLE_HOURS + 1) * HOUR_MS);
      events.reset();

      expect(await expireIdleSessions(deps())).toBe(1);

      expect(await sessionRow(session.id)).toMatchObject({
        endReason: "expired",
        endedBy: null,
      });
      expect(await sessionRow(fresh.session.id)).toMatchObject({
        endedAt: null,
      });
      expect(await itemRow(bread.id)).toBeUndefined();
    });

    it("is held off by the heartbeat", async () => {
      const { session } = await claimOne(shopper);
      await ageSession(session.id, (SHOPPING_SESSION_IDLE_HOURS + 1) * HOUR_MS);

      await heartbeat(deps(), shopper, { sessionIds: [session.id] });

      expect(await expireIdleSessions(deps())).toBe(0);
    });

    it("sweeps sessions ended past the retention", async () => {
      const { session } = await claimOne(shopper);
      await endSession(deps(), shopper, {
        ...mutation(),
        sessionId: session.id,
      });
      const recent = await claimOne(shopper);
      await endSession(deps(), shopper, {
        ...mutation(),
        sessionId: recent.session.id,
      });
      await harness.db
        .update(shoppingSessions)
        .set({
          endedAt: new Date(
            Date.now() - (SHOPPING_SESSION_RETENTION_DAYS + 1) * DAY_MS,
          ),
        })
        .where(eq(shoppingSessions.id, session.id));

      expect(await sweepEndedSessions(harness.db)).toBe(1);
      expect(await sessionRow(recent.session.id)).toBeDefined();
    });
  });

  describe("purchases", () => {
    /** Two items on the list, the bread in the shopper's cart. */
    const shopBread = async () => {
      const bread = await add("pane");
      const milk = await add("latte");
      const { session } = await claimOne(shopper);
      await check(shopper, session.id, bread.id);
      return { bread, milk, sessionId: session.id };
    };

    const ends: Array<[string, (sessionId: string) => Promise<unknown>]> = [
      [
        "completed",
        (sessionId) =>
          endSession(deps(), shopper, { ...mutation(), sessionId }),
      ],
      [
        "interrupted",
        (sessionId) => interruptSession(deps(), owner, { sessionId }),
      ],
      [
        "expired",
        async (sessionId) => {
          await ageSession(
            sessionId,
            (SHOPPING_SESSION_IDLE_HOURS + 1) * HOUR_MS,
          );
          await expireIdleSessions(deps());
        },
      ],
      [
        "revoked",
        () =>
          removeMember(deps(), owner, {
            ...mutation(),
            listId,
            userId: shopper,
          }),
      ],
    ];

    it.each(ends)(
      "records the checked items only when %s",
      async (reason, end) => {
        const { bread, milk, sessionId } = await shopBread();
        const checkedAt = (await itemRow(bread.id))?.checkedAt;

        await end(sessionId);

        expect((await sessionRow(sessionId))?.endReason).toBe(reason);
        expect(await purchasesOf(sessionId)).toMatchObject([
          {
            tenantId: MAIN_TENANT_ID,
            listId,
            name: "pane",
            categoryCode: null,
            purchasedAt: checkedAt,
          },
        ]);
        expect(await itemRow(bread.id)).toBeUndefined();
        expect(await itemRow(milk.id)).toBeDefined();
      },
    );

    it("files each item under the session of its own list", async () => {
      const other = await newList();
      await member(Role.Shopper, other, shopper);
      const bread = await add("pane");
      const milk = await add("latte", other);
      const first = await claimOne(shopper);
      const second = await claimOne(shopper, other);
      await check(shopper, first.session.id, bread.id);
      await setItemChecked(
        deps(),
        shopper,
        {
          ...mutation(),
          listId: other,
          itemId: milk.id,
          sessionId: second.session.id,
        },
        true,
      );

      for (const { session } of [first, second]) {
        await endSession(deps(), shopper, {
          ...mutation(),
          sessionId: session.id,
        });
      }

      expect(await purchasesOf(first.session.id)).toMatchObject([
        { listId, name: "pane" },
      ]);
      expect(await purchasesOf(second.session.id)).toMatchObject([
        { listId: other, name: "latte" },
      ]);
    });

    it("records a check that comes after the end, once", async () => {
      const { milk, sessionId } = await shopBread();
      await interruptSession(deps(), owner, { sessionId });
      const late = { ...mutation(), listId, itemId: milk.id, sessionId };

      await setItemChecked(deps(), shopper, late, true);
      await setItemChecked(deps(), shopper, late, true);
      await check(shopper, sessionId, milk.id);

      const names = (await purchasesOf(sessionId)).map((p) => p.name);
      expect(names.sort()).toEqual(["latte", "pane"]);
    });

    it("keeps the item as it was bought", async () => {
      const milk = await add("latte");
      const linked = await updateItem(deps(), owner, {
        ...mutation(),
        listId,
        itemId: milk.id,
        product: { name: "Latte intero", categoryCode: "dairy" },
        quantity: 1.5,
        unitCode: "l",
        note: "fresco",
      });
      const productId = linked?.product?.id;
      if (!productId) throw new Error("no product linked");
      const { session } = await claimOne(shopper);
      await check(shopper, session.id, milk.id);
      await endSession(deps(), shopper, {
        ...mutation(),
        sessionId: session.id,
      });

      await updateProduct(deps(), owner, {
        ...mutation(),
        productId,
        name: "Latte di capra",
        categoryCode: "other",
      });

      expect(await purchasesOf(session.id)).toMatchObject([
        {
          name: "Latte intero",
          categoryCode: "dairy",
          quantity: 1.5,
          unitCode: "l",
          note: "fresco",
        },
      ]);
    });

    it("does not record an item deleted from the list", async () => {
      const { bread, sessionId } = await shopBread();
      await deleteItem(deps(), owner, {
        ...mutation(),
        listId,
        itemId: bread.id,
      });

      await endSession(deps(), shopper, { ...mutation(), sessionId });

      expect(await purchasesOf(sessionId)).toEqual([]);
    });

    it("goes with its session past the retention", async () => {
      const old = await shopBread();
      await endSession(deps(), shopper, {
        ...mutation(),
        sessionId: old.sessionId,
      });
      const recent = await shopBread();
      await endSession(deps(), shopper, {
        ...mutation(),
        sessionId: recent.sessionId,
      });
      await harness.db
        .update(shoppingSessions)
        .set({
          endedAt: new Date(
            Date.now() - (SHOPPING_SESSION_RETENTION_DAYS + 1) * DAY_MS,
          ),
        })
        .where(eq(shoppingSessions.id, old.sessionId));

      await sweepEndedSessions(harness.db);

      expect(await purchasesOf(old.sessionId)).toEqual([]);
      expect(await purchasesOf(recent.sessionId)).toHaveLength(1);
    });

    it("goes with its list", async () => {
      const { sessionId } = await shopBread();
      await endSession(deps(), shopper, { ...mutation(), sessionId });

      await deleteList(deps(), owner, { ...mutation(), listId });

      expect(await purchasesOf(sessionId)).toEqual([]);
    });
  });

  describe("revocation", () => {
    it("ends the session of a member who loses Shop", async () => {
      const bread = await add("pane");
      const { session } = await claimOne(shopper);
      await check(shopper, session.id, bread.id);

      await setMember(deps(), owner, {
        ...mutation(),
        listId,
        userId: shopper,
        permissions: Role.Viewer,
      });

      expect(await sessionRow(session.id)).toMatchObject({
        endReason: "revoked",
        endedBy: owner,
      });
      expect(await itemRow(bread.id)).toBeUndefined();
    });

    it("keeps the session when Shop stays", async () => {
      const { session } = await claimOne(shopper);

      await setMember(deps(), owner, {
        ...mutation(),
        listId,
        userId: shopper,
        permissions: Role.Editor,
      });

      expect(await sessionRow(session.id)).toMatchObject({ endedAt: null });
    });

    it("ends the session of a member removed", async () => {
      const { session } = await claimOne(shopper);

      await removeMember(deps(), owner, {
        ...mutation(),
        listId,
        userId: shopper,
      });

      expect(await sessionRow(session.id)).toMatchObject({
        endReason: "revoked",
      });
    });

    it("ends the sessions of a suspended or deleted account", async () => {
      const admin = await makeUser(harness, MAIN_TENANT_ID, { role: "admin" });
      const bread = await add("pane");
      const { session } = await claimOne(shopper);
      await check(shopper, session.id, bread.id);

      await setStatus(deps(), admin, { userId: shopper, status: "suspended" });

      expect(await sessionRow(session.id)).toMatchObject({
        endReason: "revoked",
        endedBy: admin,
      });
      expect(await itemRow(bread.id)).toBeUndefined();

      const editor = await member(Role.Editor);
      const milk = await add("latte");
      const second = await claimOne(editor);
      await check(editor, second.session.id, milk.id);

      await deleteUser(deps(), admin, editor);

      expect(await itemRow(milk.id)).toBeUndefined();
      expect((await claimOne(owner)).status).toBe("claimed");
    });

    it("goes with its list", async () => {
      const { session } = await claimOne(shopper);

      await deleteList(deps(), owner, { ...mutation(), listId });

      expect(await sessionRow(session.id)).toBeUndefined();
    });
  });

  describe("reading", () => {
    it("tells the members who is shopping", async () => {
      const viewer = await member(Role.Viewer);
      expect(await activeSession(deps(), viewer, listId)).toBeNull();

      const { session } = await claimOne(shopper);

      expect(await activeSession(deps(), viewer, listId)).toEqual(session);
      const stranger = await makeUser(harness, MAIN_TENANT_ID);
      await expect(activeSession(deps(), stranger, listId)).rejects.toThrow(
        /forbidden/i,
      );
    });

    it("names the shopper on each list summary", async () => {
      const viewer = await member(Role.Viewer);
      const other = await newList();
      await member(Role.Viewer, other, viewer);

      const { session } = await claimOne(shopper);

      const seen = await getLists(deps(), viewer);
      expect(
        seen.map((list) => [list.id, list.activeSession?.id ?? null]),
      ).toEqual(
        expect.arrayContaining([
          [listId, session.id],
          [other, null],
        ]),
      );

      await endSession(deps(), shopper, {
        ...mutation(),
        sessionId: session.id,
      });
      const after = await getLists(deps(), viewer);
      expect(after.every((list) => list.activeSession === null)).toBe(true);
    });

    it("lists the caller's open sessions and those asked about", async () => {
      const other = await newList();
      await member(Role.Shopper, other, shopper);
      const ended = await claimOne(shopper);
      await interruptSession(deps(), owner, { sessionId: ended.session.id });
      const open = await claimOne(shopper, other);

      expect(
        (await mySessions(deps(), shopper, { sessionIds: [] })).map(
          (s) => s.id,
        ),
      ).toEqual([open.session.id]);

      const asked = await mySessions(deps(), shopper, {
        sessionIds: [ended.session.id],
      });
      expect(asked.map((s) => [s.id, s.endReason])).toEqual([
        [ended.session.id, "interrupted"],
        [open.session.id, null],
      ]);
      // Someone else's sessions are not told.
      expect(
        await mySessions(deps(), owner, { sessionIds: [open.session.id] }),
      ).toEqual([]);
    });
  });
});
