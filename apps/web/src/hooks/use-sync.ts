import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";

/**
 * Sends the mutations queued while offline, then marks every cached query as
 * stale and refetches the ones on screen. Resolves once those are back.
 */
export function useSync(): { sync: () => Promise<void>; syncing: boolean } {
  const queryClient = useQueryClient();
  const [syncing, setSyncing] = useState(false);

  const sync = useCallback(async () => {
    setSyncing(true);
    try {
      await queryClient.resumePausedMutations();
      await queryClient.invalidateQueries();
    } finally {
      setSyncing(false);
    }
  }, [queryClient]);

  return { sync, syncing };
}
