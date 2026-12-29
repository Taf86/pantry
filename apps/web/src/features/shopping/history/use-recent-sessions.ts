import type { RecentSession } from "@pantry/shared";
import {
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";

import { pruneHistory } from "@/lib/history-cache";
import { keys } from "@/lib/keys";
import { trpc } from "@/lib/trpc";

const fetchRecent = async (client: QueryClient): Promise<RecentSession[]> => {
  const told = await trpc.shopping.recent.query();
  pruneHistory(client, told);
  return told;
};

/** The ended sessions with purchases on the lists the user can read. */
export const useRecentSessions = () => {
  const client = useQueryClient();
  return useQuery({
    queryKey: keys.shoppingRecent(),
    queryFn: () => fetchRecent(client),
  });
};

export const useSessionPurchases = (sessionId: string) =>
  useQuery({
    queryKey: keys.shoppingRecentSession(sessionId),
    queryFn: () => trpc.shopping.purchases.query({ sessionId }),
  });
