import {
  FALLBACK_CATEGORY,
  Permission,
  serializeDates,
  uuidv7,
  type CategoryCode,
  type PurchasedItem,
  type RecentSession,
  type RecentSessionDetail,
  type SessionPurchasesInput,
  type UnitCode,
} from "@pantry/shared";
import { TRPCError } from "@trpc/server";
import {
  and,
  asc,
  count,
  desc,
  eq,
  inArray,
  isNotNull,
  sql,
  type SQL,
} from "drizzle-orm";

import type { Database, Executor } from "../../db/client.js";
import { categories } from "../../db/schema/catalog.js";
import type { listItems } from "../../db/schema/list-items.js";
import { listMembers } from "../../db/schema/list-members.js";
import { lists } from "../../db/schema/lists.js";
import { products } from "../../db/schema/products.js";
import { purchasedItems } from "../../db/schema/purchased-items.js";
import { shoppingSessions } from "../../db/schema/shopping-sessions.js";
import { users } from "../../db/schema/users.js";
import { asMember, memberCan } from "../lists/membership.js";

export interface PurchaseDeps {
  db: Database;
}

/**
 * Records as bought under the session the items just deleted from its list
 * (docs/shopping-history.md §4). To be given the rows the delete returned, in
 * its transaction: that is what makes each item recorded exactly once.
 */
export const recordPurchasesTx = async (
  tx: Executor,
  sessionId: string,
  deleted: ReadonlyArray<typeof listItems.$inferSelect>,
): Promise<void> => {
  if (deleted.length === 0) return;

  const productIds = [
    ...new Set(deleted.flatMap((item) => item.productId ?? [])),
  ];
  const known =
    productIds.length === 0
      ? []
      : await tx
          .select({
            id: products.id,
            name: products.name,
            categoryCode: products.categoryCode,
          })
          .from(products)
          .where(inArray(products.id, productIds));
  const productOf = new Map(known.map((product) => [product.id, product]));

  await tx.insert(purchasedItems).values(
    deleted.map((item) => {
      const product = item.productId
        ? productOf.get(item.productId)
        : undefined;
      return {
        id: uuidv7(),
        tenantId: item.tenantId,
        sessionId,
        listId: item.listId,
        name: product?.name ?? item.rawText,
        categoryCode: product?.categoryCode ?? null,
        quantity: item.quantity,
        unitCode: item.unitCode,
        note: item.note,
        // Never in the cart here: a check that came after the session's end.
        purchasedAt: item.checkedAt ?? sql`now()`,
      };
    }),
  );
};

/**
 * The ended sessions that bought something, latest first, on the lists the
 * user can read now. No paging: the retention bounds them.
 */
export const recentSessions = async (
  deps: PurchaseDeps,
  userId: string,
): Promise<RecentSession[]> => selectVisible(deps.db, userId);

/**
 * One of those sessions, with what it bought in aisle order. Any other, be it
 * hidden from the user, still open, empty or unknown, is NOT_FOUND alike.
 */
export const sessionPurchases = async (
  deps: PurchaseDeps,
  userId: string,
  input: SessionPurchasesInput,
): Promise<RecentSessionDetail> => {
  const [session] = await selectVisible(
    deps.db,
    userId,
    eq(shoppingSessions.id, input.sessionId),
  );
  if (!session) {
    throw new TRPCError({ code: "NOT_FOUND", message: "No such session." });
  }
  return { ...session, items: await selectPurchases(deps.db, session.id) };
};

/** The one place that says who sees which session (§5). */
const selectVisible = async (
  db: Executor,
  userId: string,
  where?: SQL,
): Promise<RecentSession[]> => {
  const rows = await db
    .select({
      id: shoppingSessions.id,
      listId: shoppingSessions.listId,
      listName: lists.name,
      userId: shoppingSessions.userId,
      userDisplayName: users.displayName,
      startedAt: shoppingSessions.startedAt,
      endedAt: sql<Date>`${shoppingSessions.endedAt}`.mapWith(
        shoppingSessions.endedAt,
      ),
      itemCount: count(purchasedItems.id),
    })
    .from(shoppingSessions)
    .innerJoin(lists, eq(lists.id, shoppingSessions.listId))
    .innerJoin(listMembers, asMember(userId))
    .innerJoin(users, eq(users.id, shoppingSessions.userId))
    // Inner: a session that bought nothing is not history.
    .innerJoin(
      purchasedItems,
      eq(purchasedItems.sessionId, shoppingSessions.id),
    )
    .where(
      and(
        isNotNull(shoppingSessions.endedAt),
        memberCan(Permission.Read),
        where,
      ),
    )
    .groupBy(shoppingSessions.id, lists.id, users.id)
    .orderBy(desc(shoppingSessions.endedAt), desc(shoppingSessions.id));
  return rows.map((row) => serializeDates(row));
};

const selectPurchases = async (
  db: Executor,
  sessionId: string,
): Promise<PurchasedItem[]> => {
  const rows = await db
    .select({
      id: purchasedItems.id,
      name: purchasedItems.name,
      categoryCode: purchasedItems.categoryCode,
      quantity: purchasedItems.quantity,
      unitCode: purchasedItems.unitCode,
      note: purchasedItems.note,
      purchasedAt: purchasedItems.purchasedAt,
    })
    .from(purchasedItems)
    .innerJoin(
      categories,
      eq(
        categories.code,
        sql`coalesce(${purchasedItems.categoryCode}, ${FALLBACK_CATEGORY})`,
      ),
    )
    .where(eq(purchasedItems.sessionId, sessionId))
    .orderBy(
      asc(categories.sortOrder),
      sql`lower(${purchasedItems.name})`,
      asc(purchasedItems.id),
    );
  return rows.map((row) =>
    serializeDates({
      ...row,
      categoryCode: row.categoryCode as CategoryCode | null,
      unitCode: row.unitCode as UnitCode | null,
    }),
  );
};
