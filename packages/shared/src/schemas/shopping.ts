import * as z from "zod";

import { categoryCodeSchema, unitCodeSchema } from "../catalog.js";
import { MAX_LISTS_PER_CLAIM } from "../constants.js";
import { entityIdSchema, mutationSchema, userIdSchema } from "./common.js";
import { listItemSchema, type ListItem } from "./items.js";

/**
 * Why a shopping session ended:
 * - `completed`: its holder ended it;
 * - `expired`: nothing heard from it for `SHOPPING_SESSION_IDLE_HOURS`;
 * - `interrupted`: a manager of the list ended it;
 * - `revoked`: its holder lost `Shop` on the list, or the account.
 */
export const SessionEndReasons = [
  "completed",
  "expired",
  "interrupted",
  "revoked",
] as const;
export type SessionEndReason = (typeof SessionEndReasons)[number];
export const sessionEndReasonSchema = z.enum(SessionEndReasons);

export const shoppingSessionSchema = z.object({
  id: entityIdSchema,
  listId: entityIdSchema,
  userId: userIdSchema,
  userDisplayName: z.string(),
  startedAt: z.string(),
  /** Server time of the last contact from the holder. */
  lastSeenAt: z.string(),
  endedAt: z.string().nullable(),
  endReason: sessionEndReasonSchema.nullable(),
  /** Who ended it, when someone did; null once that user is deleted. */
  endedBy: userIdSchema.nullable(),
  endedByDisplayName: z.string().nullable(),
});
export type ShoppingSession = z.infer<typeof shoppingSessionSchema>;

const listIdsSchema = z
  .array(entityIdSchema)
  .min(1)
  .max(MAX_LISTS_PER_CLAIM)
  .refine((ids) => new Set(ids).size === ids.length, {
    error: "Duplicate list ids",
  });

export const claimInputSchema = z.object({ listIds: listIdsSchema });
export type ClaimInput = z.infer<typeof claimInputSchema>;

/**
 * The outcome for one list of a claim:
 * - `claimed`: a new session of the caller;
 * - `own`: the caller already held it, maybe from another device;
 * - `held`: someone else holds it; `session` is theirs and there are no items.
 */
export type ClaimResult =
  | {
      listId: string;
      status: "claimed" | "own";
      session: ShoppingSession;
      items: ListItem[];
    }
  | { listId: string; status: "held"; session: ShoppingSession };

export const claimResultSchema = z.discriminatedUnion("status", [
  z.object({
    listId: entityIdSchema,
    status: z.enum(["claimed", "own"]),
    session: shoppingSessionSchema,
    items: z.array(listItemSchema),
  }),
  z.object({
    listId: entityIdSchema,
    status: z.literal("held"),
    session: shoppingSessionSchema,
  }),
]);

export const heartbeatInputSchema = z.object({
  sessionIds: z.array(entityIdSchema).min(1).max(MAX_LISTS_PER_CLAIM),
});
export type HeartbeatInput = z.infer<typeof heartbeatInputSchema>;

/** Queued offline: ending twice, or a session ended meanwhile, is a no-op. */
export const endSessionInputSchema = mutationSchema.extend({
  sessionId: entityIdSchema,
});
export type EndSessionInput = z.infer<typeof endSessionInputSchema>;

export const interruptSessionInputSchema = z.object({
  sessionId: entityIdSchema,
});
export type InterruptSessionInput = z.infer<typeof interruptSessionInputSchema>;

/**
 * The caller's open sessions, plus the ones it asks about whatever their
 * state: a device back online learns how the sessions it kept ended.
 */
export const mySessionsInputSchema = z
  .object({
    sessionIds: z.array(entityIdSchema).max(MAX_LISTS_PER_CLAIM).default([]),
  })
  .default({ sessionIds: [] });
export type MySessionsInput = z.infer<typeof mySessionsInputSchema>;

/** Check or uncheck an item under the caller's session. Queued offline. */
export const checkItemInputSchema = mutationSchema.extend({
  listId: entityIdSchema,
  itemId: entityIdSchema,
  sessionId: entityIdSchema,
});
export type CheckItemInput = z.infer<typeof checkItemInputSchema>;

/**
 * An ended session that bought something, as the shopping history lists it
 * (docs/shopping-history.md §5).
 */
export const recentSessionSchema = z.object({
  id: entityIdSchema,
  listId: entityIdSchema,
  listName: z.string(),
  userId: userIdSchema,
  userDisplayName: z.string(),
  startedAt: z.string(),
  endedAt: z.string(),
  itemCount: z.number().int().positive(),
});
export type RecentSession = z.infer<typeof recentSessionSchema>;

/** An item as it was when bought: later changes to its product do not show. */
export const purchasedItemSchema = z.object({
  id: entityIdSchema,
  name: z.string(),
  categoryCode: categoryCodeSchema.nullable(),
  quantity: z.number().nullable(),
  unitCode: unitCodeSchema.nullable(),
  note: z.string().nullable(),
  purchasedAt: z.string(),
});
export type PurchasedItem = z.infer<typeof purchasedItemSchema>;

export const recentSessionDetailSchema = recentSessionSchema.extend({
  items: z.array(purchasedItemSchema),
});
export type RecentSessionDetail = z.infer<typeof recentSessionDetailSchema>;

export const sessionPurchasesInputSchema = z.object({
  sessionId: entityIdSchema,
});
export type SessionPurchasesInput = z.infer<typeof sessionPurchasesInputSchema>;
