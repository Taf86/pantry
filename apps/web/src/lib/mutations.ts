import { onlineManager, type QueryClient } from "@tanstack/react-query";
import type {
  CheckItemInput,
  ClaimInput,
  ClaimResult,
  CreateItemsInput,
  CreateListInput,
  DeleteItemInput,
  DeleteListInput,
  EndSessionInput,
  InterruptSessionInput,
  ListItem,
  ListMembers,
  ListSummary,
  NewItem,
  ProductRef,
  RemoveMemberInput,
  SetMemberInput,
  ShoppingSession,
  UpdateItemInput,
  UpdateListInput,
  UpdateProductInput,
  User,
} from "@pantry/shared";
import { parseItemText, Role } from "@pantry/shared";
import i18n from "i18next";
import { toast } from "@/components/ui/toast";
import {
  findCatalogProduct,
  findItem,
  findListSummary,
  patchProduct,
  removeItems,
  removeListMember,
  removeListSummary,
  renameList,
  upsertItems,
  upsertListSummary,
  sortItems,
} from "./cache";
import { forgetListHistory, invalidateHistory } from "./history-cache";
import { keys } from "./keys";
import {
  adoptOwnSessions,
  clearActiveSession,
  dropCheckedItems,
  dropOwnSessions,
  meId,
} from "./shopping-cache";
import { isApiError, isRetriable, trpc } from "./trpc";

export const MUTATION = {
  listCreate: "lists.create",
  listUpdate: "lists.update",
  listDelete: "lists.delete",
  listMemberSet: "lists.members.set",
  listMemberRemove: "lists.members.remove",
  itemCreate: "items.create",
  itemUpdate: "items.update",
  itemDelete: "items.delete",
  productUpdate: "catalog.products.update",
  itemCheck: "items.check",
  itemUncheck: "items.uncheck",
  shoppingClaim: "shopping.claim",
  shoppingEnd: "shopping.end",
  shoppingInterrupt: "shopping.interrupt",
} as const;

export type MutationName = (typeof MUTATION)[keyof typeof MUTATION];

const QUEUEABLE: ReadonlySet<string> = new Set<string>([
  MUTATION.listCreate,
  MUTATION.listUpdate,
  MUTATION.listDelete,
  MUTATION.itemCreate,
  MUTATION.itemUpdate,
  MUTATION.itemDelete,
  MUTATION.productUpdate,
  MUTATION.itemCheck,
  MUTATION.itemUncheck,
  MUTATION.shoppingEnd,
]);

export const isQueueable = (mutationKey: unknown): boolean =>
  Array.isArray(mutationKey) &&
  typeof mutationKey[0] === "string" &&
  QUEUEABLE.has(mutationKey[0]);

export const listScope = (listId: string): string => `list:${listId}`;

export class OfflineError extends Error {
  constructor() {
    super("offline");
    this.name = "OfflineError";
  }
}

export const isOfflineError = (error: unknown): error is OfflineError =>
  error instanceof OfflineError;

const describeError = (error: unknown): string => {
  if (isOfflineError(error)) return i18n.t("feature.sync.needsNetwork");
  switch (isApiError(error) ? error.data?.code : undefined) {
    case "FORBIDDEN":
      return i18n.t("error.forbidden");
    case "BAD_REQUEST":
      return i18n.t("error.notAllowed");
    case "NOT_FOUND":
      return i18n.t("error.notFound");
    case "CONFLICT":
      return i18n.t("error.conflict");
    default:
      return i18n.t("error.unknown");
  }
};

const report = (error: unknown): void => {
  toast.add({ type: "error", description: describeError(error) });
};

const retry = (failureCount: number, error: unknown): boolean =>
  isRetriable(error) && failureCount < 8;

const retryDelay = (attempt: number): number =>
  Math.min(1000 * 2 ** attempt, 30_000);

export const registerMutationDefaults = (client: QueryClient): void => {
  const invalidateIndex = () =>
    void client.invalidateQueries({ queryKey: keys.lists(), exact: true });

  client.setMutationDefaults([MUTATION.listCreate], {
    mutationFn: (input: CreateListInput) => trpc.lists.create.mutate(input),
    onMutate: (input: CreateListInput) => {
      const me = client.getQueryData<User | null>(keys.me()) ?? null;
      upsertListSummary(client, {
        id: input.id,
        name: input.name,
        createdBy: me?.id ?? "",
        createdByDisplayName: me?.displayName ?? "",
        permissions: Role.Owner,
        activeSession: null,
      });
    },
    onSuccess: (created: ListSummary) => upsertListSummary(client, created),
    onError: (error: unknown, input: CreateListInput) => {
      removeListSummary(client, input.id);
      report(error);
    },
    retry,
    retryDelay,
  });

  client.setMutationDefaults([MUTATION.listUpdate], {
    mutationFn: (input: UpdateListInput) => trpc.lists.update.mutate(input),
    onMutate: (input: UpdateListInput) => {
      const previous = findListSummary(client, input.listId)?.name;
      renameList(client, input.listId, input.name);
      return { previous };
    },
    onSuccess: (_data, input: UpdateListInput) => {
      invalidateIndex();
      void client.invalidateQueries({
        queryKey: keys.list(input.listId),
        exact: true,
      });
    },
    onError: (error: unknown, input: UpdateListInput, context: unknown) => {
      const previous = (context as { previous?: string } | undefined)?.previous;
      if (previous !== undefined) renameList(client, input.listId, previous);
      report(error);
    },
    retry,
    retryDelay,
  });

  client.setMutationDefaults([MUTATION.listDelete], {
    mutationFn: (input: DeleteListInput) => trpc.lists.delete.mutate(input),
    onMutate: (input: DeleteListInput) => {
      const previous = findListSummary(client, input.listId);
      removeListSummary(client, input.listId);
      return { previous };
    },
    onSuccess: (_data, input: DeleteListInput) => {
      removeListSummary(client, input.listId);
      client.removeQueries({ queryKey: keys.list(input.listId) });
      forgetListHistory(client, input.listId);
    },
    onError: (error: unknown, _input: DeleteListInput, context: unknown) => {
      const previous = (context as { previous?: ListSummary } | undefined)
        ?.previous;
      if (previous) upsertListSummary(client, previous);
      report(error);
    },
    retry,
    retryDelay,
  });

  registerItemMutations(client);
  registerShoppingMutations(client);

  const onlineOnly = { networkMode: "always" as const, retry: false };
  const requireOnline = (): void => {
    if (!onlineManager.isOnline()) throw new OfflineError();
  };

  const adoptMembers = (listId: string, members: ListMembers): void => {
    client.setQueryData<ListMembers>(keys.listMembers(listId), () => members);
  };

  client.setMutationDefaults([MUTATION.listMemberSet], {
    mutationFn: (input: SetMemberInput) => {
      requireOnline();
      return trpc.lists.members.set.mutate(input);
    },
    onSuccess: (members: ListMembers, input: SetMemberInput) =>
      adoptMembers(input.listId, members),
    onError: report,
    ...onlineOnly,
  });

  client.setMutationDefaults([MUTATION.listMemberRemove], {
    mutationFn: (input: RemoveMemberInput) => {
      requireOnline();
      return trpc.lists.members.remove.mutate(input);
    },
    onSuccess: (_data: void, input: RemoveMemberInput) => {
      const me = client.getQueryData<User | null>(keys.me())?.id;
      if (input.userId === me) {
        removeListSummary(client, input.listId);
        client.removeQueries({ queryKey: keys.list(input.listId) });
        forgetListHistory(client, input.listId);
        return;
      }
      removeListMember(client, input.listId, input.userId);
      void client.invalidateQueries({
        queryKey: keys.listMembers(input.listId),
      });
    },
    onError: report,
    ...onlineOnly,
  });
};

/**
 * What an item looks like until the server answers: its text as typed, the
 * measure the shared parser finds in it unless the client chose one, and the
 * product of the picked suggestion, if any and known here, else none yet.
 */
export const optimisticItem = (
  listId: string,
  item: NewItem,
  createdBy: string | null,
  now = new Date().toISOString(),
  picked?: ProductRef,
): ListItem => {
  const parsed =
    item.quantity === undefined ? parseItemText(item.rawText) : undefined;
  return {
    id: item.id,
    listId,
    rawText: item.rawText.trim(),
    product: picked ?? null,
    quantity: parsed ? (parsed.quantity ?? null) : (item.quantity ?? null),
    unitCode: parsed ? (parsed.unitCode ?? null) : (item.unitCode ?? null),
    note: item.note ?? null,
    resolution: picked ? "resolved" : "pending",
    checkedAt: null,
    checkedBy: null,
    createdBy,
    createdAt: now,
    updatedAt: now,
  };
};

/**
 * The item as the update will leave it. A product linked by name shows that
 * name at once; its id, and a product linked by id, arrive with the answer.
 */
export const patchItem = (item: ListItem, input: UpdateItemInput): ListItem => {
  const link = input.product;
  return {
    ...item,
    ...(input.quantity !== undefined && {
      quantity: input.quantity,
      unitCode: input.unitCode ?? null,
    }),
    ...(input.note !== undefined && { note: input.note }),
    ...(link &&
      "name" in link && {
        product: {
          id: item.product?.id ?? "",
          name: link.name,
          categoryCode: link.categoryCode ?? null,
        },
        resolution: "manual" as const,
      }),
  };
};

const pickedProduct = (
  client: QueryClient,
  productId: string | undefined,
): ProductRef | undefined => {
  const product = productId ? findCatalogProduct(client, productId) : undefined;
  return (
    product && {
      id: product.id,
      name: product.name,
      categoryCode: product.categoryCode,
    }
  );
};

const registerItemMutations = (client: QueryClient): void => {
  client.setMutationDefaults([MUTATION.itemCreate], {
    mutationFn: (input: CreateItemsInput) => trpc.items.create.mutate(input),
    onMutate: (input: CreateItemsInput) => {
      const me = client.getQueryData<User | null>(keys.me())?.id ?? null;
      const added = input.items
        .filter((item) => !findItem(client, input.listId, item.id))
        .map((item) =>
          optimisticItem(
            input.listId,
            item,
            me,
            undefined,
            pickedProduct(client, item.productId),
          ),
        );
      upsertItems(client, input.listId, added);
      return { added: added.map((item) => item.id) };
    },
    onSuccess: (items: ListItem[], input: CreateItemsInput) =>
      upsertItems(client, input.listId, items),
    onError: (error: unknown, input: CreateItemsInput, context: unknown) => {
      const added = (context as { added?: string[] } | undefined)?.added;
      if (added) removeItems(client, input.listId, added);
      report(error);
    },
    retry,
    retryDelay,
  });

  client.setMutationDefaults([MUTATION.itemUpdate], {
    mutationFn: (input: UpdateItemInput) => trpc.items.update.mutate(input),
    onMutate: (input: UpdateItemInput) => {
      const previous = findItem(client, input.listId, input.itemId);
      if (previous) {
        upsertItems(client, input.listId, [patchItem(previous, input)]);
      }
      return { previous };
    },
    onSuccess: (item: ListItem | null, input: UpdateItemInput) => {
      // Null: the item is gone on the server, deleted meanwhile.
      if (item) upsertItems(client, input.listId, [item]);
      else removeItems(client, input.listId, [input.itemId]);
    },
    onError: (error: unknown, input: UpdateItemInput, context: unknown) => {
      const previous = (context as { previous?: ListItem } | undefined)
        ?.previous;
      if (previous) upsertItems(client, input.listId, [previous]);
      report(error);
    },
    retry,
    retryDelay,
  });

  client.setMutationDefaults([MUTATION.productUpdate], {
    mutationFn: (input: UpdateProductInput) =>
      trpc.catalog.products.update.mutate(input),
    onMutate: (input: UpdateProductInput) => {
      const previous = patchProduct(client, {
        id: input.productId,
        ...(input.name !== undefined && { name: input.name }),
        ...(input.categoryCode !== undefined && {
          categoryCode: input.categoryCode,
        }),
      });
      return { previous };
    },
    onSuccess: (product: ProductRef) => {
      patchProduct(client, product);
    },
    onError: (error: unknown, _input: UpdateProductInput, context: unknown) => {
      const previous = (context as { previous?: ProductRef } | undefined)
        ?.previous;
      if (previous) patchProduct(client, previous);
      report(error);
    },
    retry,
    retryDelay,
  });

  client.setMutationDefaults([MUTATION.itemDelete], {
    mutationFn: (input: DeleteItemInput) => trpc.items.delete.mutate(input),
    onMutate: (input: DeleteItemInput) => {
      const previous = findItem(client, input.listId, input.itemId);
      removeItems(client, input.listId, [input.itemId]);
      return { previous };
    },
    onError: (error: unknown, input: DeleteItemInput, context: unknown) => {
      const previous = (context as { previous?: ListItem } | undefined)
        ?.previous;
      if (previous) upsertItems(client, input.listId, [previous]);
      report(error);
    },
    retry,
    retryDelay,
  });
};

/** Puts the item in the cart, or takes it out, as the server will. */
export const checkedItem = (
  item: ListItem,
  checked: boolean,
  by: string | null,
  now = new Date().toISOString(),
): ListItem =>
  checked
    ? {
        ...item,
        checkedAt: item.checkedAt ?? now,
        checkedBy: item.checkedBy ?? by,
      }
    : { ...item, checkedAt: null, checkedBy: null };

/** Lists whose shopping sessions are open on the server: the claim's. */
export const claimedSessions = (results: readonly ClaimResult[]) =>
  results.filter(
    (result): result is Extract<ClaimResult, { items: ListItem[] }> =>
      result.status !== "held",
  );

const registerShoppingMutations = (client: QueryClient): void => {
  const onlineOnly = { networkMode: "always" as const, retry: false };

  // Online only: the claim is what tells the device the list is its own.
  client.setMutationDefaults([MUTATION.shoppingClaim], {
    mutationFn: (input: ClaimInput) => {
      if (!onlineManager.isOnline()) throw new OfflineError();
      return trpc.shopping.claim.mutate(input);
    },
    onSuccess: (results: ClaimResult[]) => {
      const mine = claimedSessions(results);
      // The freshest items there are, to enter the shop with (§7.1).
      for (const result of mine) {
        client.setQueryData<ListItem[]>(
          keys.listItems(result.listId),
          sortItems(result.items),
        );
      }
      adoptOwnSessions(
        client,
        mine.map((result) => result.session),
      );
      for (const result of results) {
        if (result.status === "held") {
          const summary = findListSummary(client, result.listId);
          if (summary) {
            upsertListSummary(client, {
              ...summary,
              activeSession: result.session,
            });
          }
        }
      }
    },
    onError: report,
    ...onlineOnly,
  });

  const toggle = (checked: boolean) => ({
    mutationFn: (input: CheckItemInput) =>
      checked
        ? trpc.items.check.mutate(input)
        : trpc.items.uncheck.mutate(input),
    onMutate: (input: CheckItemInput) => {
      const previous = findItem(client, input.listId, input.itemId);
      if (previous) {
        upsertItems(client, input.listId, [
          checkedItem(previous, checked, meId(client)),
        ]);
      }
      return { previous };
    },
    onSuccess: (item: ListItem | null, input: CheckItemInput) => {
      if (item) {
        upsertItems(client, input.listId, [item]);
        return;
      }
      // Gone (a late check on an ended session deletes it), or a replay:
      // the server's list says which.
      void client.invalidateQueries({
        queryKey: keys.listItems(input.listId),
        exact: true,
      });
      // A late check is also a purchase of the session it came too late for.
      invalidateHistory(client);
    },
    onError: (error: unknown, input: CheckItemInput, context: unknown) => {
      const previous = (context as { previous?: ListItem } | undefined)
        ?.previous;
      if (previous) upsertItems(client, input.listId, [previous]);
      report(error);
    },
    retry,
    retryDelay,
  });

  client.setMutationDefaults([MUTATION.itemCheck], toggle(true));
  client.setMutationDefaults([MUTATION.itemUncheck], toggle(false));

  // Queued: the device leaves the shop at once, the server learns later.
  client.setMutationDefaults([MUTATION.shoppingEnd], {
    mutationFn: (input: EndSessionInput) => trpc.shopping.end.mutate(input),
    onMutate: (input: EndSessionInput) => {
      const [session] = dropOwnSessions(client, [input.sessionId]);
      if (!session) return {};
      clearActiveSession(client, session.listId, session.id);
      const checked = dropCheckedItems(client, session.listId);
      return { session, checked };
    },
    onSuccess: () => invalidateHistory(client),
    onError: (error: unknown, _input: EndSessionInput, context: unknown) => {
      const { session, checked } =
        (context as
          { session?: ShoppingSession; checked?: ListItem[] } | undefined) ??
        {};
      if (session) {
        adoptOwnSessions(client, [session]);
        if (checked) upsertItems(client, session.listId, checked);
      }
      report(error);
    },
    retry,
    retryDelay,
  });

  client.setMutationDefaults([MUTATION.shoppingInterrupt], {
    mutationFn: (input: InterruptSessionInput) => {
      if (!onlineManager.isOnline()) throw new OfflineError();
      return trpc.shopping.interrupt.mutate(input);
    },
    onSuccess: (session: ShoppingSession) => {
      clearActiveSession(client, session.listId, session.id);
    },
    onError: report,
    ...onlineOnly,
  });
};

/**
 * Runs a registered mutation outside a component, in the queue of its list:
 * for actions on several lists at once, as ending all the sessions.
 */
export const runListMutation = (
  client: QueryClient,
  name: MutationName,
  listId: string,
  variables: unknown,
): void => {
  client
    .getMutationCache()
    .build(client, { mutationKey: [name], scope: { id: listScope(listId) } })
    .execute(variables)
    .catch(() => {
      // Reported by the mutation's own onError.
    });
};
