import type { QueryClient } from "@tanstack/react-query";
import type { ListItem, ShoppingSession, User } from "@pantry/shared";

import { findListSummary, upsertListSummary } from "./cache";
import { keys } from "./keys";

/**
 * Client side of the shopping session (docs/list-items.md §7). The device
 * keeps the user's open sessions in a persisted query, so shopping goes on
 * after a restart without network; the list summaries carry who is shopping
 * each list, for everyone else.
 */

export const meId = (client: QueryClient): string | null =>
  client.getQueryData<User | null>(keys.me())?.id ?? null;

export const getOwnSessions = (client: QueryClient): ShoppingSession[] =>
  client.getQueryData<ShoppingSession[]>(keys.shoppingSessions()) ?? [];

export const ownSessionOf = (
  client: QueryClient,
  listId: string,
): ShoppingSession | undefined =>
  getOwnSessions(client).find((session) => session.listId === listId);

const bySession = (a: ShoppingSession, b: ShoppingSession): number =>
  a.startedAt.localeCompare(b.startedAt) ||
  (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** One session per list: a newer one for the same list replaces it. */
export const adoptOwnSessions = (
  client: QueryClient,
  sessions: readonly ShoppingSession[],
): void => {
  if (sessions.length === 0) return;
  client.setQueryData<ShoppingSession[]>(keys.shoppingSessions(), (current) => {
    const byList = new Map((current ?? []).map((s) => [s.listId, s]));
    for (const session of sessions) byList.set(session.listId, session);
    return [...byList.values()].sort(bySession);
  });
  for (const session of sessions)
    setActiveSession(client, session.listId, session);
};

export const dropOwnSessions = (
  client: QueryClient,
  sessionIds: readonly string[],
): ShoppingSession[] => {
  const gone = new Set(sessionIds);
  const dropped = getOwnSessions(client).filter((s) => gone.has(s.id));
  if (dropped.length === 0) return [];
  client.setQueryData<ShoppingSession[]>(keys.shoppingSessions(), (current) =>
    (current ?? []).filter((s) => !gone.has(s.id)),
  );
  return dropped;
};

/** Who is shopping the list, on its summary; null frees it. */
export const setActiveSession = (
  client: QueryClient,
  listId: string,
  session: ShoppingSession | null,
): void => {
  const summary = findListSummary(client, listId);
  if (summary)
    upsertListSummary(client, { ...summary, activeSession: session });
};

/** Frees the list on its summary, if this is still the session shown. */
export const clearActiveSession = (
  client: QueryClient,
  listId: string,
  sessionId: string,
): void => {
  const summary = findListSummary(client, listId);
  if (summary?.activeSession?.id === sessionId) {
    upsertListSummary(client, { ...summary, activeSession: null });
  }
};

/** What any end of a session does to the cart (§7.3). */
export const dropCheckedItems = (
  client: QueryClient,
  listId: string,
): ListItem[] => {
  const items = client.getQueryData<ListItem[]>(keys.listItems(listId));
  const checked = items?.filter((item) => item.checkedAt !== null) ?? [];
  if (checked.length > 0) {
    client.setQueryData<ListItem[]>(keys.listItems(listId), (current) =>
      current?.filter((item) => item.checkedAt === null),
    );
  }
  return checked;
};

export const getNotices = (client: QueryClient): ShoppingSession[] =>
  client.getQueryData<ShoppingSession[]>(keys.shoppingNotices()) ?? [];

export const addNotices = (
  client: QueryClient,
  ended: readonly ShoppingSession[],
): void => {
  const told = ended.filter((session) => session.endReason !== "completed");
  if (told.length === 0) return;
  client.setQueryData<ShoppingSession[]>(keys.shoppingNotices(), (current) => {
    const known = new Set((current ?? []).map((s) => s.id));
    return [...(current ?? []), ...told.filter((s) => !known.has(s.id))];
  });
};

export const dismissNotice = (client: QueryClient, sessionId: string): void => {
  client.setQueryData<ShoppingSession[]>(keys.shoppingNotices(), (current) =>
    (current ?? []).filter((s) => s.id !== sessionId),
  );
};

/**
 * Own sessions this device closed and whose `shopping.end` has not reached
 * the server yet: the server still calls them open.
 */
export const endingSessionIds = (
  client: QueryClient,
  endMutation: string,
): Set<string> =>
  new Set(
    client
      .getMutationCache()
      .getAll()
      .filter(
        (m) =>
          m.options.mutationKey?.[0] === endMutation &&
          m.state.status !== "success",
      )
      .map((m) => (m.state.variables as { sessionId: string }).sessionId),
  );

/**
 * Applies what the server says of the sessions: those it calls open stay or
 * come in (another device of the user may have claimed them), those it calls
 * ended go, with a notice when someone else ended them (§7.5). Returns the
 * lists whose sessions ended, whose items must be read again.
 */
export const reconcileOwnSessions = (
  client: QueryClient,
  told: readonly ShoppingSession[],
  ending: ReadonlySet<string>,
): string[] => {
  const known = getOwnSessions(client);
  const open = told.filter((s) => s.endedAt === null && !ending.has(s.id));
  const ended = told.filter((s) => s.endedAt !== null);
  const openIds = new Set(open.map((s) => s.id));
  // Known here, not open on the server, and not told how: gone with its list.
  const vanished = known.filter(
    (s) =>
      !openIds.has(s.id) &&
      !ending.has(s.id) &&
      !ended.some((e) => e.id === s.id),
  );

  const endedKnown = ended.filter((e) => known.some((s) => s.id === e.id));
  dropOwnSessions(
    client,
    [...endedKnown, ...vanished].map((s) => s.id),
  );
  client.setQueryData<ShoppingSession[]>(
    keys.shoppingSessions(),
    [...open].sort(bySession),
  );
  for (const session of open) setActiveSession(client, session.listId, session);
  for (const session of endedKnown) {
    clearActiveSession(client, session.listId, session.id);
  }
  addNotices(client, endedKnown);
  return [...endedKnown, ...vanished].map((s) => s.listId);
};
