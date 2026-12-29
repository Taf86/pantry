import { QueryClient } from "@tanstack/react-query";
import type {
  PurchasedItem,
  RecentSession,
  RecentSessionDetail,
  User,
} from "@pantry/shared";
import { beforeEach, describe, expect, it } from "vitest";

import { groupByCategory } from "@/features/list-items/format";
import { pruneHistory } from "@/lib/history-cache";
import { keys } from "@/lib/keys";
import { MUTATION, registerMutationDefaults } from "@/lib/mutations";
import { applyServerEvent, resyncAfterReconnect } from "@/lib/socket";

const LIST = "0199a0d0-0000-7000-8000-ffffffffffff";
const OTHER = "0199a0d0-0000-7000-8000-eeeeeeeeeeee";
const ON_LIST = "0199a0d1-0000-7000-8000-000000000001";
const ON_OTHER = "0199a0d1-0000-7000-8000-000000000002";
const NOW = "2026-12-14T10:00:00.000Z";

const aSession = (id: string, listId: string): RecentSession => ({
  id,
  listId,
  listName: "Casa",
  userId: "mate",
  userDisplayName: "Mate",
  startedAt: NOW,
  endedAt: NOW,
  itemCount: 1,
});

const anItem = (
  name: string,
  categoryCode: PurchasedItem["categoryCode"],
): PurchasedItem => ({
  id: name,
  name,
  categoryCode,
  quantity: null,
  unitCode: null,
  note: null,
  purchasedAt: NOW,
});

describe("shopping history cache", () => {
  let client: QueryClient;

  const recent = () =>
    client
      .getQueryData<RecentSession[]>(keys.shoppingRecent())
      ?.map((session) => session.id);
  const detail = (id: string) =>
    client.getQueryData<RecentSessionDetail>(keys.shoppingRecentSession(id));
  const stale = (key: readonly unknown[]) =>
    client.getQueryState(key)?.isInvalidated;

  beforeEach(() => {
    client = new QueryClient();
    registerMutationDefaults(client);
    client.setQueryData<User>(keys.me(), { id: "me" } as User);
    const sessions = [aSession(ON_LIST, LIST), aSession(ON_OTHER, OTHER)];
    client.setQueryData(keys.shoppingRecent(), sessions);
    for (const session of sessions) {
      client.setQueryData<RecentSessionDetail>(
        keys.shoppingRecentSession(session.id),
        { ...session, items: [anItem("pane", "bakery")] },
      );
    }
  });

  const expectForgotten = () => {
    expect(recent()).toEqual([ON_OTHER]);
    expect(detail(ON_LIST)).toBeUndefined();
    expect(detail(ON_OTHER)).toBeDefined();
  };

  it("reads the history again when a session ends", () => {
    applyServerEvent(client, {
      type: "session.ended",
      listId: LIST,
      sessionId: ON_LIST,
      reason: "completed",
      endedBy: "mate",
    });

    expect(stale(keys.shoppingRecent())).toBe(true);
    expect(stale(keys.shoppingRecentSession(ON_LIST))).toBe(true);
  });

  it("reads it again after a reconnection", () => {
    resyncAfterReconnect(client);

    expect(stale(keys.shoppingRecent())).toBe(true);
  });

  it("forgets what a deleted list bought", () => {
    applyServerEvent(client, { type: "list.deleted", listId: LIST });

    expectForgotten();
  });

  it("forgets it when the user loses the list", () => {
    applyServerEvent(client, {
      type: "list.member.changed",
      listId: LIST,
      userId: "me",
      permissions: null,
    });

    expectForgotten();
  });

  it("keeps it when someone else loses the list", () => {
    applyServerEvent(client, {
      type: "list.member.changed",
      listId: LIST,
      userId: "mate",
      permissions: null,
    });

    expect(recent()).toEqual([ON_LIST, ON_OTHER]);
    expect(detail(ON_LIST)).toBeDefined();
  });

  it.each([
    [MUTATION.listDelete, { listId: LIST }],
    [MUTATION.listMemberRemove, { listId: LIST, userId: "me" }],
  ])("forgets it on the user's own %s", async (name, variables) => {
    await client
      .getMutationCache()
      .build(client, {
        ...client.getMutationDefaults([name]),
        mutationKey: [name],
        mutationFn: () => Promise.resolve(),
      })
      .execute(variables);

    expectForgotten();
  });

  it("drops the details the server no longer tells of", () => {
    pruneHistory(client, [aSession(ON_OTHER, OTHER)]);

    expect(detail(ON_LIST)).toBeUndefined();
    expect(detail(ON_OTHER)).toBeDefined();
  });

  it("groups the purchases by aisle, the unfiled under other", () => {
    const groups = groupByCategory(
      [
        anItem("mele", "produce"),
        anItem("pere", "produce"),
        anItem("sacchetti", "other"),
        anItem("boh", null),
      ],
      (item) => item.categoryCode,
    );

    expect(groups.map((g) => [g.code, g.items.map((i) => i.name)])).toEqual([
      ["produce", ["mele", "pere"]],
      ["other", ["sacchetti", "boh"]],
    ]);
  });
});
