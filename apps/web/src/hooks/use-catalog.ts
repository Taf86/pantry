import {
  buildSuggestionIndex,
  type CatalogSync,
  type SuggestionIndex,
} from "@pantry/shared";
import {
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { useMemo } from "react";

import { mergeCatalog } from "../lib/cache";
import { keys } from "../lib/keys";
import { trpc } from "../lib/trpc";

/** Changes arrive as `product.upserted` events: polling is only a safety net. */
const CATALOG_STALE_MS = 5 * 60_000;

/**
 * Fetches the whole catalog the first time, then only what changed since the
 * cursor of the copy already kept (persisted with the other queries).
 */
export const fetchCatalog = async (
  client: QueryClient,
): Promise<CatalogSync> => {
  const current = client.getQueryData<CatalogSync>(keys.catalog());
  const since = current?.cursor ?? undefined;
  const next = await trpc.catalog.products.sync.query(
    since === undefined ? {} : { since },
  );
  return mergeCatalog(current, next);
};

/** The tenant's products and aliases, kept on the device for suggestions. */
export const useCatalog = () => {
  const client = useQueryClient();
  return useQuery({
    queryKey: keys.catalog(),
    queryFn: () => fetchCatalog(client),
    staleTime: CATALOG_STALE_MS,
  });
};

/** The catalog indexed for suggestions; empty until it has loaded. */
export const useSuggestionIndex = (): SuggestionIndex => {
  const { data } = useCatalog();
  return useMemo(
    () => buildSuggestionIndex(data?.products ?? [], data?.aliases ?? []),
    [data],
  );
};
