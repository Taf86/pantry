import type { QueryClient } from "@tanstack/react-query";
import type { RecentSession, RecentSessionDetail } from "@pantry/shared";

import { keys } from "./keys";

/**
 * Client side of the shopping history (docs/shopping-history.md §6.3). What
 * was read stays readable offline, so what the user may no longer read has to
 * leave the cache, not just go stale.
 */

/** The list of sessions and every detail: read again when next shown. */
export const invalidateHistory = (client: QueryClient): void => {
  void client.invalidateQueries({ queryKey: keys.shoppingRecent() });
};

/** Reset, not removed: a detail on screen asks again, and learns it is gone. */
const forgetDetails = (
  client: QueryClient,
  gone: (detail: RecentSessionDetail) => boolean,
): void => {
  void client.resetQueries({
    queryKey: keys.shoppingRecent(),
    predicate: (query) => {
      if (query.queryKey.length <= keys.shoppingRecent().length) return false;
      const detail = query.state.data as RecentSessionDetail | undefined;
      return detail !== undefined && gone(detail);
    },
  });
};

/** The list was deleted, or the user lost it: its history goes too. */
export const forgetListHistory = (
  client: QueryClient,
  listId: string,
): void => {
  client.setQueryData<RecentSession[]>(keys.shoppingRecent(), (current) =>
    current?.filter((session) => session.listId !== listId),
  );
  forgetDetails(client, (detail) => detail.listId === listId);
  invalidateHistory(client);
};

/**
 * Drops the details of sessions the server no longer tells of: past the
 * retention, or on a list lost while this device was offline.
 */
export const pruneHistory = (
  client: QueryClient,
  told: readonly RecentSession[],
): void => {
  const known = new Set(told.map((session) => session.id));
  forgetDetails(client, (detail) => !known.has(detail.id));
};
