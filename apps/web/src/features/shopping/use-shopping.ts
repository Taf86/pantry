import {
  MAX_LISTS_PER_CLAIM,
  SHOPPING_HEARTBEAT_MS,
  type ShoppingSession,
} from "@pantry/shared";
import {
  useIsMutating,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";

import { useIsOnline } from "@/hooks/use-is-online";
import { useNow } from "@/hooks/use-now";
import { formatRelative } from "@/lib/dates";
import { keys } from "@/lib/keys";
import { isQueueable, MUTATION } from "@/lib/mutations";
import {
  endingSessionIds,
  getOwnSessions,
  reconcileOwnSessions,
} from "@/lib/shopping-cache";
import { trpc } from "@/lib/trpc";

/**
 * Asks the server about the sessions this device knows, and applies the
 * answer (docs/list-items.md §7.5): the lists of the ended ones are read
 * again, their checked items gone.
 */
const fetchOwnSessions = async (
  client: QueryClient,
): Promise<ShoppingSession[]> => {
  const known = getOwnSessions(client)
    .map((session) => session.id)
    .slice(0, MAX_LISTS_PER_CLAIM);
  const told = await trpc.shopping.mine.query({ sessionIds: known });
  const ended = reconcileOwnSessions(
    client,
    told,
    endingSessionIds(client, MUTATION.shoppingEnd),
  );
  for (const listId of ended) {
    void client.invalidateQueries({
      queryKey: keys.listItems(listId),
      exact: true,
    });
  }
  return getOwnSessions(client);
};

/** The user's open sessions; offline, the ones this device kept. */
export const useOwnSessions = () => {
  const client = useQueryClient();
  return useQuery({
    queryKey: keys.shoppingSessions(),
    queryFn: () => fetchOwnSessions(client),
    // Restored from the device it looks fresh, but a restart is exactly
    // when the sessions may have ended meanwhile (§7.5).
    refetchOnMount: "always",
  });
};

export const useShoppingNotices = () =>
  useQuery<ShoppingSession[]>({
    queryKey: keys.shoppingNotices(),
    queryFn: () => [],
    staleTime: Infinity,
  });

/**
 * Keeps the user's sessions alive while online: mounted once for the whole
 * app, as a session goes on while the user looks at other pages.
 */
export const useShoppingSync = (): void => {
  const sessions = useOwnSessions();
  const online = useIsOnline();
  const idsKey = (sessions.data ?? []).map((s) => s.id).join(",");

  useEffect(() => {
    if (!online || idsKey === "") return;
    const sessionIds = idsKey.split(",").slice(0, MAX_LISTS_PER_CLAIM);
    const beat = () => {
      trpc.shopping.heartbeat.mutate({ sessionIds }).catch(() => {
        // Best effort: the next contact will do.
      });
    };
    const timer = setInterval(beat, SHOPPING_HEARTBEAT_MS);
    return () => clearInterval(timer);
  }, [online, idsKey]);
};

export type SyncState =
  | { kind: "online" }
  | { kind: "syncing" }
  | { kind: "offline"; pending: number };

/** Network and queue state, for the status always shown while shopping. */
export const useSyncState = (): SyncState => {
  const online = useIsOnline();
  const queued = useIsMutating({
    predicate: (mutation) => isQueueable(mutation.options.mutationKey),
  });
  if (!online) return { kind: "offline", pending: queued };
  return queued > 0 ? { kind: "syncing" } : { kind: "online" };
};

/** "seen 3 minutes ago", from the holder's last contact with the server. */
export const useSeen = (session: ShoppingSession): string => {
  const { t, i18n } = useTranslation();
  const now = useNow();
  return t("feature.shopping.seen", {
    when: formatRelative(session.lastSeenAt, i18n.language, now),
  });
};
