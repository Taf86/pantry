import { can, Permission, type ListSummary } from "@pantry/shared";

const SHOP = Permission.Read | Permission.Shop;

/** The lists the user may shop, in the order they are listed. */
export const shoppableLists = (
  lists: readonly ListSummary[] | undefined,
): ListSummary[] => (lists ?? []).filter((list) => can(list.permissions, SHOP));

/** Someone else is shopping it: it cannot be taken on (§7.4). */
export const isHeldByOther = (list: ListSummary, me: string | null): boolean =>
  list.activeSession !== null &&
  list.activeSession !== undefined &&
  list.activeSession.userId !== me;

/** The lists that can be claimed now, leaving out those already taken on. */
export const claimableLists = (
  lists: readonly ListSummary[] | undefined,
  me: string | null,
  taken: ReadonlySet<string> = new Set(),
): ListSummary[] =>
  shoppableLists(lists).filter(
    (list) => !isHeldByOther(list, me) && !taken.has(list.id),
  );
