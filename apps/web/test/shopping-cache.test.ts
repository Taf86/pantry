import { QueryClient } from "@tanstack/react-query";
import {
  Role,
  type ClaimResult,
  type ListItem,
  type ListSummary,
  type ShoppingSession,
  type User,
} from "@pantry/shared";
import { beforeEach, describe, expect, it } from "vitest";

import { sortItems, upsertItems } from "@/lib/cache";
import { keys } from "@/lib/keys";
import { MUTATION, registerMutationDefaults } from "@/lib/mutations";
import {
  getNotices,
  getOwnSessions,
  reconcileOwnSessions,
} from "@/lib/shopping-cache";
import { applyServerEvent } from "@/lib/socket";

const LIST = "0199a0d0-0000-7000-8000-ffffffffffff";
const OTHER = "0199a0d0-0000-7000-8000-eeeeeeeeeeee";
const ME = "me";
const MATE = "mate";
const NOW = "2026-12-14T10:00:00.000Z";

let seq = 0;
const anItem = (overrides: Partial<ListItem> = {}): ListItem => {
  seq += 1;
  return {
    id: `0199a0d0-0000-7000-8000-${String(seq).padStart(12, "0")}`,
    listId: LIST,
    rawText: `item ${String(seq)}`,
    product: null,
    quantity: null,
    unitCode: null,
    note: null,
    resolution: "failed",
    checkedAt: null,
    checkedBy: null,
    createdBy: ME,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
};

const aSession = (
  overrides: Partial<ShoppingSession> = {},
): ShoppingSession => {
  seq += 1;
  return {
    id: `0199a0d1-0000-7000-8000-${String(seq).padStart(12, "0")}`,
    listId: LIST,
    userId: ME,
    userDisplayName: "Me",
    startedAt: NOW,
    lastSeenAt: NOW,
    endedAt: null,
    endReason: null,
    endedBy: null,
    endedByDisplayName: null,
    ...overrides,
  };
};

const aSummary = (id: string): ListSummary => ({
  id,
  name: id === LIST ? "Casa" : "Ufficio",
  createdBy: ME,
  createdByDisplayName: "Me",
  permissions: Role.Owner,
  activeSession: null,
});

const run = (
  client: QueryClient,
  name: string,
  variables: unknown,
  answer: () => Promise<unknown>,
) =>
  client
    .getMutationCache()
    .build(client, { mutationKey: [name], mutationFn: answer, retry: false })
    .execute(variables)
    .catch(() => undefined);

const never = () => new Promise<never>(() => undefined);

const itemsOf = (client: QueryClient, listId = LIST) =>
  client.getQueryData<ListItem[]>(keys.listItems(listId));

const summaryOf = (client: QueryClient, listId = LIST) =>
  client
    .getQueryData<ListSummary[]>(keys.lists())
    ?.find((list) => list.id === listId);

describe("shopping", () => {
  let client: QueryClient;

  beforeEach(() => {
    client = new QueryClient();
    registerMutationDefaults(client);
    client.setQueryData<User>(keys.me(), { id: ME } as User);
    client.setQueryData<ListSummary[]>(keys.lists(), [
      aSummary(LIST),
      aSummary(OTHER),
    ]);
    client.setQueryData<ListItem[]>(keys.listItems(LIST), []);
  });

  it("orders checked items after the others", () => {
    const cart = anItem({ rawText: "aaa", checkedAt: NOW });
    const left = anItem({ rawText: "zzz" });
    expect(sortItems([cart, left]).map((i) => i.id)).toEqual([
      left.id,
      cart.id,
    ]);
  });

  describe("claim", () => {
    it("takes up the sessions and the items of the lists claimed", async () => {
      const session = aSession();
      const items = [anItem({ rawText: "b" }), anItem({ rawText: "a" })];
      const held = aSession({ listId: OTHER, userId: MATE });
      const results: ClaimResult[] = [
        { listId: LIST, status: "claimed", session, items },
        { listId: OTHER, status: "held", session: held },
      ];

      await run(
        client,
        MUTATION.shoppingClaim,
        { listIds: [LIST, OTHER] },
        () => Promise.resolve(results),
      );

      expect(getOwnSessions(client)).toEqual([session]);
      expect(itemsOf(client)?.map((i) => i.rawText)).toEqual(["a", "b"]);
      expect(summaryOf(client)?.activeSession).toEqual(session);
      expect(summaryOf(client, OTHER)?.activeSession).toEqual(held);
    });
  });

  describe("checking", () => {
    it("moves an item to the cart at once, and back on failure", async () => {
      const item = anItem();
      upsertItems(client, LIST, [item]);
      const input = {
        mutationId: crypto.randomUUID(),
        listId: LIST,
        itemId: item.id,
        sessionId: "s",
      };

      let refuse: (error: Error) => void = () => undefined;
      const done = run(
        client,
        MUTATION.itemCheck,
        input,
        () =>
          new Promise((_, reject) => {
            refuse = reject;
          }),
      );
      await Promise.resolve();
      expect(itemsOf(client)?.[0]?.checkedBy).toBe(ME);

      refuse(new Error("refused"));
      await done;
      expect(itemsOf(client)?.[0]?.checkedAt).toBeNull();
    });

    it("takes an item out of the cart", async () => {
      const item = anItem({ checkedAt: NOW, checkedBy: ME });
      upsertItems(client, LIST, [item]);

      void run(
        client,
        MUTATION.itemUncheck,
        {
          mutationId: crypto.randomUUID(),
          listId: LIST,
          itemId: item.id,
          sessionId: "s",
        },
        never,
      );
      await Promise.resolve();

      expect(itemsOf(client)?.[0]).toMatchObject({
        checkedAt: null,
        checkedBy: null,
      });
    });
  });

  describe("ending", () => {
    it("leaves the shop at once, with the cart emptied", async () => {
      const session = aSession();
      client.setQueryData(keys.shoppingSessions(), [session]);
      const cart = anItem({ checkedAt: NOW });
      const left = anItem();
      upsertItems(client, LIST, [cart, left]);

      void run(
        client,
        MUTATION.shoppingEnd,
        { mutationId: crypto.randomUUID(), sessionId: session.id },
        never,
      );
      await Promise.resolve();

      expect(getOwnSessions(client)).toEqual([]);
      expect(itemsOf(client)?.map((i) => i.id)).toEqual([left.id]);
    });

    it("brings the session and the cart back if the end is refused", async () => {
      const session = aSession();
      client.setQueryData(keys.shoppingSessions(), [session]);
      const cart = anItem({ checkedAt: NOW });
      upsertItems(client, LIST, [cart]);

      await run(
        client,
        MUTATION.shoppingEnd,
        { mutationId: crypto.randomUUID(), sessionId: session.id },
        () => Promise.reject(new Error("refused")),
      );

      expect(getOwnSessions(client)).toEqual([session]);
      expect(itemsOf(client)?.map((i) => i.id)).toEqual([cart.id]);
    });
  });

  describe("reconciliation", () => {
    it("drops the sessions ended elsewhere, telling who ended them", () => {
      const kept = aSession({ listId: OTHER });
      const lost = aSession();
      client.setQueryData(keys.shoppingSessions(), [kept, lost]);

      const ended = reconcileOwnSessions(
        client,
        [
          kept,
          {
            ...lost,
            endedAt: NOW,
            endReason: "interrupted",
            endedBy: MATE,
            endedByDisplayName: "Anna",
          },
        ],
        new Set(),
      );

      expect(ended).toEqual([LIST]);
      expect(getOwnSessions(client)).toEqual([kept]);
      expect(getNotices(client)).toMatchObject([
        { id: lost.id, endReason: "interrupted", endedByDisplayName: "Anna" },
      ]);
    });

    it("says nothing of a session the user completed elsewhere", () => {
      const session = aSession();
      client.setQueryData(keys.shoppingSessions(), [session]);

      reconcileOwnSessions(
        client,
        [{ ...session, endedAt: NOW, endReason: "completed", endedBy: ME }],
        new Set(),
      );

      expect(getOwnSessions(client)).toEqual([]);
      expect(getNotices(client)).toEqual([]);
    });

    it("does not bring back a session this device is ending", () => {
      const session = aSession();

      reconcileOwnSessions(client, [session], new Set([session.id]));

      expect(getOwnSessions(client)).toEqual([]);
    });

    it("takes up a session opened on another device", () => {
      const session = aSession();

      reconcileOwnSessions(client, [session], new Set());

      expect(getOwnSessions(client)).toEqual([session]);
    });
  });

  describe("server events", () => {
    it("shows who started shopping a list", () => {
      const theirs = aSession({ userId: MATE, userDisplayName: "Marco" });

      applyServerEvent(client, {
        type: "session.started",
        listId: LIST,
        session: theirs,
      });

      expect(summaryOf(client)?.activeSession).toEqual(theirs);
      expect(getOwnSessions(client)).toEqual([]);
    });

    it("takes up a session the user started on another device", () => {
      const mine = aSession();

      applyServerEvent(client, {
        type: "session.started",
        listId: LIST,
        session: mine,
      });

      expect(getOwnSessions(client)).toEqual([mine]);
    });

    it("frees the list when its session ends", () => {
      const theirs = aSession({ userId: MATE });
      applyServerEvent(client, {
        type: "session.started",
        listId: LIST,
        session: theirs,
      });

      applyServerEvent(client, {
        type: "session.ended",
        listId: LIST,
        sessionId: theirs.id,
        reason: "completed",
        endedBy: MATE,
      });

      expect(summaryOf(client)?.activeSession).toBeNull();
    });
  });
});
