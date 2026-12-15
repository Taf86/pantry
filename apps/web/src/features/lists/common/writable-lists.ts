import { Permission, can, type ListSummary } from "@pantry/shared";

/** The lists the user can add items to, in the order they are listed. */
export const writableLists = (
  lists: readonly ListSummary[] | undefined,
): ListSummary[] =>
  (lists ?? []).filter((list) => can(list.permissions, Permission.Write));

/**
 * Where adding items starts when no list was chosen: the lists page when
 * there is none to add to, where one can be made.
 */
export const listItemsPath = (
  lists: readonly ListSummary[] | undefined,
): string => {
  const first = writableLists(lists)[0];
  return first ? `/list-items/${first.id}` : "/lists";
};
