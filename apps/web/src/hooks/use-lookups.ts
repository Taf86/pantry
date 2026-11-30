import { useQuery } from "@tanstack/react-query";

import { keys } from "../lib/keys";
import { trpc } from "../lib/trpc";

/** Seeded on the server and changed only by a deploy: a day is plenty. */
const LOOKUPS_STALE_MS = 24 * 60 * 60_000;

export const useLookups = () =>
  useQuery({
    queryKey: keys.lookups(),
    queryFn: () => trpc.catalog.lookups.query(),
    staleTime: LOOKUPS_STALE_MS,
  });
