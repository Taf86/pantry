import type { QueryClient } from "@tanstack/react-query";
import {
  Categories,
  type CatalogProduct,
  type CatalogSync,
  type ListItem,
  type ListMembers,
  type ListSummary,
  type ProductRef,
} from "@pantry/shared";

import { keys } from "./keys";

const upsertById = <T extends { id: string }>(
  items: readonly T[] | undefined,
  next: T,
): T[] => {
  const current = items ?? [];
  const at = current.findIndex((item) => item.id === next.id);
  if (at === -1) return [...current, next];

  const copy = [...current];
  copy[at] = next;
  return copy;
};

const removeById = <T extends { id: string }>(
  items: readonly T[] | undefined,
  id: string,
): T[] => (items ?? []).filter((item) => item.id !== id);

const compareListSummaries = (a: ListSummary, b: ListSummary): number => {
  if (a.permissions !== b.permissions) return b.permissions - a.permissions;
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
};

export const upsertListSummary = (
  client: QueryClient,
  summary: ListSummary,
): void => {
  client.setQueryData<ListSummary[]>(keys.lists(), (current) =>
    upsertById(current, summary).sort(compareListSummaries),
  );
};

export const removeListSummary = (
  client: QueryClient,
  listId: string,
): void => {
  client.setQueryData<ListSummary[]>(keys.lists(), (current) =>
    removeById(current, listId),
  );
};

export const findListSummary = (
  client: QueryClient,
  listId: string,
): ListSummary | undefined =>
  client
    .getQueryData<ListSummary[]>(keys.lists())
    ?.find((list) => list.id === listId);

export const renameList = (
  client: QueryClient,
  listId: string,
  name: string,
): void => {
  const previous = findListSummary(client, listId);
  if (previous) upsertListSummary(client, { ...previous, name });
  client.setQueryData<ListMembers>(
    keys.listMembers(listId),
    (current) => current && { ...current, listName: name },
  );
};

export const removeListMember = (
  client: QueryClient,
  listId: string,
  userId: string,
): void => {
  client.setQueryData<ListMembers>(
    keys.listMembers(listId),
    (current) =>
      current && {
        ...current,
        members: current.members.filter((m) => m.userId !== userId),
      },
  );
};

const CATEGORY_ORDER = new Map(
  Categories.map((category) => [category.code, category.sortOrder]),
);
const OTHER_ORDER = CATEGORY_ORDER.get("other") ?? 0;

const categoryOrder = (item: ListItem): number =>
  (item.product?.categoryCode &&
    CATEGORY_ORDER.get(item.product.categoryCode)) ||
  OTHER_ORDER;

/** The name an item is shown under: its product's, else what was typed. */
export const itemName = (item: ListItem): string =>
  item.product?.name ?? item.rawText;

/**
 * The order of a list on screen, as the server gives it: unchecked first,
 * then by aisle (items without a product under "other"), then by name, then
 * oldest first.
 */
export const compareItems = (a: ListItem, b: ListItem): number =>
  Number(a.checkedAt !== null) - Number(b.checkedAt !== null) ||
  categoryOrder(a) - categoryOrder(b) ||
  itemName(a).localeCompare(itemName(b), undefined, { sensitivity: "base" }) ||
  a.createdAt.localeCompare(b.createdAt) ||
  (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export const sortItems = (items: readonly ListItem[]): ListItem[] =>
  [...items].sort(compareItems);

/**
 * Only lists whose items are already cached are touched: a partial array
 * would pass for the whole list.
 */
const updateItems = (
  client: QueryClient,
  listId: string,
  update: (items: ListItem[]) => ListItem[],
): void => {
  client.setQueryData<ListItem[]>(
    keys.listItems(listId),
    (current) => current && update(current),
  );
};

export const upsertItems = (
  client: QueryClient,
  listId: string,
  items: readonly ListItem[],
): void => {
  updateItems(client, listId, (current) =>
    sortItems(items.reduce((acc, item) => upsertById(acc, item), current)),
  );
};

export const removeItems = (
  client: QueryClient,
  listId: string,
  itemIds: readonly string[],
): void => {
  const gone = new Set(itemIds);
  updateItems(client, listId, (current) =>
    current.filter((item) => !gone.has(item.id)),
  );
};

/**
 * Shows a product's new name or category on every cached item linked to it,
 * in every list. Returns the product as it was, if any item showed it, so the
 * change can be undone.
 */
export const patchProduct = (
  client: QueryClient,
  product: Pick<ProductRef, "id"> & Partial<ProductRef>,
): ProductRef | undefined => {
  let previous: ProductRef | undefined;
  for (const query of client.getQueryCache().findAll({ queryKey: ["list"] })) {
    const [, listId, kind] = query.queryKey;
    if (kind !== "items" || typeof listId !== "string") continue;
    updateItems(client, listId, (current) => {
      let touched = false;
      const next = current.map((item) => {
        if (item.product?.id !== product.id) return item;
        previous ??= item.product;
        touched = true;
        return { ...item, product: { ...item.product, ...product } };
      });
      return touched ? sortItems(next) : current;
    });
  }
  return previous;
};

export const findItem = (
  client: QueryClient,
  listId: string,
  itemId: string,
): ListItem | undefined =>
  client
    .getQueryData<ListItem[]>(keys.listItems(listId))
    ?.find((item) => item.id === itemId);

/**
 * Applies a sync to the catalog kept so far. Rows are keyed (products by id,
 * aliases by text), so one read twice by the overlapping sync just replaces
 * itself.
 */
export const mergeCatalog = (
  current: CatalogSync | undefined,
  next: CatalogSync,
): CatalogSync => {
  if (!current) return next;
  const products = new Map(current.products.map((p) => [p.id, p]));
  for (const product of next.products) products.set(product.id, product);
  const aliases = new Map(current.aliases.map((a) => [a.normalizedText, a]));
  for (const alias of next.aliases) aliases.set(alias.normalizedText, alias);
  return {
    products: [...products.values()],
    aliases: [...aliases.values()],
    cursor: next.cursor ?? current.cursor,
  };
};

export const findCatalogProduct = (
  client: QueryClient,
  productId: string,
): CatalogProduct | undefined =>
  client
    .getQueryData<CatalogSync>(keys.catalog())
    ?.products.find((product) => product.id === productId);
