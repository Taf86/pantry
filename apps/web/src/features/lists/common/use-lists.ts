import { queryOptions, useQuery } from "@tanstack/react-query";

import { sortItems } from "@/lib/cache";
import { keys } from "@/lib/keys";
import { trpc } from "@/lib/trpc";

export const useLists = () =>
  useQuery({
    queryKey: keys.lists(),
    queryFn: () => trpc.lists.list.query(),
  });

export const useListMembers = (listId: string) =>
  useQuery({
    queryKey: keys.listMembers(listId),
    queryFn: () => trpc.lists.members.get.query({ listId }),
  });

/** The items of a list, in the order they are shown. */
export const listItemsQuery = (listId: string) =>
  queryOptions({
    queryKey: keys.listItems(listId),
    queryFn: () =>
      trpc.items.list.query({ listId }).then((items) => sortItems(items)),
  });

export const useListItems = (listId: string) =>
  useQuery(listItemsQuery(listId));
