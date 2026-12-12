import { QueryClient } from "@tanstack/react-query";
import type {
  CatalogAlias,
  CatalogProduct,
  CatalogSync,
  ListItem,
  User,
} from "@pantry/shared";
import { beforeEach, describe, expect, it } from "vitest";

import { mergeCatalog } from "@/lib/cache";
import { keys } from "@/lib/keys";
import { MUTATION, registerMutationDefaults } from "@/lib/mutations";
import { applyServerEvent, resyncAfterReconnect } from "@/lib/socket";

const LIST = "0199a0d0-0000-7000-8000-ffffffffffff";
const TENANT = "00000000-0000-4000-8000-000000000001";

const aProduct = (overrides: Partial<CatalogProduct> = {}): CatalogProduct => ({
  id: crypto.randomUUID(),
  name: "Latte",
  normalizedName: "latte",
  categoryCode: "dairy",
  lastQuantity: 1,
  lastUnitCode: "l",
  useCount: 3,
  lastUsedAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:00:00.000Z",
  ...overrides,
});

const anAlias = (text: string, productId: string): CatalogAlias => ({
  normalizedText: text,
  productId,
  updatedAt: "2026-12-01T10:00:00.000Z",
});

const sync = (overrides: Partial<CatalogSync> = {}): CatalogSync => ({
  products: [],
  aliases: [],
  cursor: null,
  ...overrides,
});

describe("catalog cache", () => {
  describe("merge", () => {
    it("takes the first sync as it is", () => {
      const first = sync({ products: [aProduct()], cursor: "c1" });
      expect(mergeCatalog(undefined, first)).toBe(first);
    });

    it("replaces rows by key and adds the new ones", () => {
      const milk = aProduct();
      const bread = aProduct({ name: "Pane", normalizedName: "pane" });
      const current = sync({
        products: [milk, bread],
        aliases: [anAlias("latte ps", milk.id)],
        cursor: "2026-12-01T10:00:00.000Z",
      });
      const renamed = { ...milk, name: "Latte intero", useCount: 4 };
      const eggs = aProduct({ name: "Uova", normalizedName: "uova" });

      const merged = mergeCatalog(
        current,
        sync({
          products: [renamed, eggs],
          aliases: [anAlias("latte ps", eggs.id), anAlias("ova", eggs.id)],
          cursor: "2026-12-02T10:00:00.000Z",
        }),
      );

      expect(merged.products).toEqual([renamed, bread, eggs]);
      expect(merged.aliases).toEqual([
        anAlias("latte ps", eggs.id),
        anAlias("ova", eggs.id),
      ]);
      expect(merged.cursor).toBe("2026-12-02T10:00:00.000Z");
    });

    it("keeps the cursor when a sync brings none", () => {
      const current = sync({ products: [aProduct()], cursor: "c1" });
      expect(mergeCatalog(current, sync()).cursor).toBe("c1");
    });
  });

  describe("events", () => {
    let client: QueryClient;

    beforeEach(() => {
      client = new QueryClient();
      registerMutationDefaults(client);
      client.setQueryData<User>(keys.me(), { id: "me" } as User);
      client.setQueryData<CatalogSync>(keys.catalog(), sync({ cursor: "c1" }));
    });

    const isStale = () =>
      client.getQueryState(keys.catalog())?.isInvalidated ?? false;

    it("fetches the catalog changes when products change", () => {
      applyServerEvent(client, {
        type: "product.upserted",
        tenantId: TENANT,
        productIds: [crypto.randomUUID()],
      });
      expect(isStale()).toBe(true);
    });

    it("fetches the catalog changes after a reconnect", () => {
      resyncAfterReconnect(client);
      expect(isStale()).toBe(true);
    });

    it("shows a picked suggestion already resolved, with its product", async () => {
      const milk = aProduct();
      client.setQueryData<CatalogSync>(
        keys.catalog(),
        sync({ products: [milk] }),
      );
      client.setQueryData<ListItem[]>(keys.listItems(LIST), []);
      const id = crypto.randomUUID();

      void client
        .getMutationCache()
        .build(client, {
          mutationKey: [MUTATION.itemCreate],
          mutationFn: () => new Promise<never>(() => undefined),
        })
        .execute({
          mutationId: crypto.randomUUID(),
          listId: LIST,
          items: [
            {
              id,
              rawText: "lat",
              productId: milk.id,
              quantity: 1,
              unitCode: "l",
            },
          ],
        });
      await Promise.resolve();

      expect(
        client.getQueryData<ListItem[]>(keys.listItems(LIST)),
      ).toMatchObject([
        {
          id,
          rawText: "lat",
          product: { id: milk.id, name: "Latte", categoryCode: "dairy" },
          quantity: 1,
          unitCode: "l",
          resolution: "resolved",
        },
      ]);
    });
  });
});
