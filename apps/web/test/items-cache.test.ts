import { QueryClient } from "@tanstack/react-query";
import type { CategoryCode, ListItem, User } from "@pantry/shared";
import { beforeEach, describe, expect, it } from "vitest";

import { sortItems, upsertItems } from "@/lib/cache";
import { keys } from "@/lib/keys";
import {
  MUTATION,
  optimisticItem,
  patchItem,
  registerMutationDefaults,
} from "@/lib/mutations";
import { applyServerEvent } from "@/lib/socket";

const LIST = "0199a0d0-0000-7000-8000-ffffffffffff";
const ME = "me";
const NOW = "2026-12-09T10:00:00.000Z";

let seq = 0;
const anItem = (overrides: Partial<ListItem> = {}): ListItem => {
  seq += 1;
  return {
    id: `0199a0d0-0000-7000-8000-${String(seq).padStart(12, "0")}`,
    listId: LIST,
    rawText: "pane",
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

const product = (name: string, categoryCode: CategoryCode | null) => ({
  id: crypto.randomUUID(),
  name,
  categoryCode,
});

const itemsOf = (client: QueryClient) =>
  client.getQueryData<ListItem[]>(keys.listItems(LIST));

const names = (client: QueryClient) =>
  itemsOf(client)?.map((item) => item.product?.name ?? item.rawText);

/**
 * Runs a mutation through the registered defaults with the given answer from
 * the server, as useAppMutation would.
 */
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

describe("list items", () => {
  let client: QueryClient;

  beforeEach(() => {
    client = new QueryClient();
    registerMutationDefaults(client);
    client.setQueryData<User>(keys.me(), { id: ME } as User);
    client.setQueryData<ListItem[]>(keys.listItems(LIST), []);
  });

  describe("order", () => {
    it("goes by aisle, items without a product under other, then by name", () => {
      const sorted = sortItems([
        anItem({ rawText: "zzz" }),
        anItem({ product: product("Latte", "dairy") }),
        anItem({ product: product("spugne", null) }),
        anItem({ product: product("zucchine", "produce") }),
        anItem({ rawText: "Aaa" }),
        anItem({ product: product("Mele", "produce") }),
      ]);

      expect(sorted.map((i) => i.product?.name ?? i.rawText)).toEqual([
        "Mele",
        "zucchine",
        "Latte",
        "Aaa",
        "spugne",
        "zzz",
      ]);
    });

    it("keeps the older of two items with the same name first", () => {
      const newer = anItem({ createdAt: "2026-12-09T11:00:00.000Z" });
      const older = anItem({ createdAt: "2026-12-09T09:00:00.000Z" });

      expect(sortItems([newer, older])).toEqual([older, newer]);
    });

    it("re-sorts on every upsert", () => {
      upsertItems(client, LIST, [anItem({ rawText: "pane" })]);
      upsertItems(client, LIST, [anItem({ rawText: "acqua" })]);

      expect(names(client)).toEqual(["acqua", "pane"]);
    });

    it("leaves alone a list whose items were never loaded", () => {
      client.removeQueries({ queryKey: keys.listItems(LIST) });

      upsertItems(client, LIST, [anItem()]);

      expect(itemsOf(client)).toBeUndefined();
    });
  });

  describe("optimistic item", () => {
    it("takes the measure the parser finds in the text", () => {
      expect(
        optimisticItem(LIST, { id: "x", rawText: " 2 kg mele " }, ME, NOW),
      ).toEqual({
        id: "x",
        listId: LIST,
        rawText: "2 kg mele",
        product: null,
        quantity: 2,
        unitCode: "kg",
        note: null,
        resolution: "pending",
        checkedAt: null,
        checkedBy: null,
        createdBy: ME,
        createdAt: NOW,
        updatedAt: NOW,
      });
    });

    it("keeps the measure the client chose, none included", () => {
      expect(
        optimisticItem(
          LIST,
          { id: "x", rawText: "2 kg mele", quantity: 1.5, unitCode: "kg" },
          ME,
        ),
      ).toMatchObject({ quantity: 1.5, unitCode: "kg" });
      expect(
        optimisticItem(
          LIST,
          { id: "x", rawText: "2 kg mele", quantity: null },
          ME,
        ),
      ).toMatchObject({ quantity: null, unitCode: null });
    });
  });

  describe("patch", () => {
    const base = anItem({
      product: product("Latte", "dairy"),
      quantity: 1,
      unitCode: "l",
      note: "intero",
      resolution: "resolved",
    });
    const input = {
      mutationId: crypto.randomUUID(),
      listId: LIST,
      itemId: base.id,
    };

    it("writes only the fields sent", () => {
      expect(patchItem(base, { ...input, note: null })).toEqual({
        ...base,
        note: null,
      });
      expect(
        patchItem(base, { ...input, quantity: 2, unitCode: null }),
      ).toEqual({ ...base, quantity: 2, unitCode: null });
    });

    it("shows a product linked by name at once", () => {
      expect(
        patchItem(base, {
          ...input,
          product: { name: "Latte di soia", categoryCode: "beverages" },
        }),
      ).toMatchObject({
        product: { name: "Latte di soia", categoryCode: "beverages" },
        resolution: "manual",
      });
    });

    it("waits for the server on a product linked by id", () => {
      expect(
        patchItem(base, {
          ...input,
          product: { productId: crypto.randomUUID() },
        }),
      ).toEqual(base);
    });
  });

  describe("mutations", () => {
    it("shows new items as pending until the server answers", async () => {
      const id = crypto.randomUUID();
      const input = {
        mutationId: crypto.randomUUID(),
        listId: LIST,
        items: [{ id, rawText: "latte" }],
      };

      void run(client, MUTATION.itemCreate, input, never);
      await Promise.resolve();
      expect(itemsOf(client)).toMatchObject([{ id, resolution: "pending" }]);

      const stored = anItem({
        id,
        rawText: "latte",
        product: product("Latte", "dairy"),
        resolution: "resolved",
      });
      await run(client, MUTATION.itemCreate, input, () =>
        Promise.resolve([stored]),
      );
      expect(itemsOf(client)).toEqual([stored]);
    });

    it("takes back new items the server refused", async () => {
      const kept = anItem();
      upsertItems(client, LIST, [kept]);

      await run(
        client,
        MUTATION.itemCreate,
        {
          mutationId: crypto.randomUUID(),
          listId: LIST,
          items: [
            { id: kept.id, rawText: "pane" },
            { id: crypto.randomUUID(), rawText: "latte" },
          ],
        },
        () => Promise.reject(new Error("refused")),
      );

      expect(itemsOf(client)).toEqual([kept]);
    });

    it("restores an item whose update failed", async () => {
      const item = anItem({ note: "prima" });
      upsertItems(client, LIST, [item]);

      await run(
        client,
        MUTATION.itemUpdate,
        {
          mutationId: crypto.randomUUID(),
          listId: LIST,
          itemId: item.id,
          note: "dopo",
        },
        () => Promise.reject(new Error("refused")),
      );

      expect(itemsOf(client)).toEqual([item]);
    });

    it("drops an item the server no longer has", async () => {
      const item = anItem();
      upsertItems(client, LIST, [item]);

      await run(
        client,
        MUTATION.itemUpdate,
        {
          mutationId: crypto.randomUUID(),
          listId: LIST,
          itemId: item.id,
          note: "x",
        },
        () => Promise.resolve(null),
      );

      expect(itemsOf(client)).toEqual([]);
    });

    const deleting = (item: ListItem) => ({
      mutationId: crypto.randomUUID(),
      listId: LIST,
      itemId: item.id,
    });

    it("removes a deleted item at once", async () => {
      const item = anItem();
      upsertItems(client, LIST, [item]);

      void run(client, MUTATION.itemDelete, deleting(item), never);
      await Promise.resolve();

      expect(itemsOf(client)).toEqual([]);
    });

    it("restores an item whose delete failed", async () => {
      const item = anItem();
      upsertItems(client, LIST, [item]);

      await run(client, MUTATION.itemDelete, deleting(item), () =>
        Promise.reject(new Error("refused")),
      );

      expect(itemsOf(client)).toEqual([item]);
    });

    it("renames and files a product in every cached list at once", async () => {
      const OTHER = "0199a0d0-0000-7000-8000-eeeeeeeeeeee";
      client.setQueryData<ListItem[]>(keys.listItems(OTHER), []);
      const milk = product("latte", null);
      const here = anItem({ product: milk });
      const there = anItem({ listId: OTHER, product: milk });
      const bread = anItem({ product: product("Pane", "bakery") });
      upsertItems(client, LIST, [here, bread]);
      upsertItems(client, OTHER, [there]);

      void run(
        client,
        MUTATION.productUpdate,
        {
          mutationId: "m",
          productId: milk.id,
          name: "Latte",
          categoryCode: "dairy",
        },
        never,
      );
      await Promise.resolve();

      const renamed = { ...milk, name: "Latte", categoryCode: "dairy" };
      expect(itemsOf(client)?.map((item) => item.product)).toEqual([
        bread.product,
        renamed,
      ]);
      expect(
        client
          .getQueryData<ListItem[]>(keys.listItems(OTHER))
          ?.map((item) => item.product),
      ).toEqual([renamed]);
    });

    it("restores a product whose update failed", async () => {
      const milk = product("Latte", "dairy");
      const item = anItem({ product: milk });
      upsertItems(client, LIST, [item]);

      await run(
        client,
        MUTATION.productUpdate,
        { mutationId: "m", productId: milk.id, categoryCode: "beverages" },
        () => Promise.reject(new Error("refused")),
      );

      expect(itemsOf(client)).toEqual([item]);
    });
  });

  describe("server events", () => {
    it("adds or replaces an item, in order", () => {
      const bread = anItem({ rawText: "pane" });
      upsertItems(client, LIST, [bread]);

      applyServerEvent(client, {
        type: "item.upserted",
        listId: LIST,
        item: anItem({ rawText: "acqua" }),
      });
      applyServerEvent(client, {
        type: "item.upserted",
        listId: LIST,
        item: { ...bread, note: "integrale" },
      });

      expect(itemsOf(client)?.map((i) => [i.rawText, i.note])).toEqual([
        ["acqua", null],
        ["pane", "integrale"],
      ]);
    });

    it("removes an item deleted elsewhere", () => {
      const item = anItem();
      upsertItems(client, LIST, [item]);

      applyServerEvent(client, {
        type: "item.deleted",
        listId: LIST,
        itemId: item.id,
      });

      expect(itemsOf(client)).toEqual([]);
    });

    it("does not bring back an item this device is deleting", async () => {
      const item = anItem();
      upsertItems(client, LIST, [item]);
      void run(
        client,
        MUTATION.itemDelete,
        { mutationId: crypto.randomUUID(), listId: LIST, itemId: item.id },
        never,
      );
      await Promise.resolve();

      applyServerEvent(client, {
        type: "item.upserted",
        listId: LIST,
        item: { ...item, note: "x" },
      });

      expect(itemsOf(client)).toEqual([]);
    });
  });
});
