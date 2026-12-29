import {
  can,
  Permission,
  serializeDates,
  sessionInterruptedNotification,
  SHOPPING_SESSION_IDLE_HOURS,
  SHOPPING_SESSION_RETENTION_DAYS,
  uuidv7,
  type CheckItemInput,
  type ClaimInput,
  type ClaimResult,
  type EndSessionInput,
  type HeartbeatInput,
  type InterruptSessionInput,
  type ListItem,
  type MySessionsInput,
  type SessionEndReason,
  type ShoppingSession,
} from "@pantry/shared";
import { TRPCError } from "@trpc/server";
import {
  and,
  asc,
  eq,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Logger } from "pino";

import type { AppConfig } from "../../config/env.js";
import type { Database, Executor } from "../../db/client.js";
import { listItems } from "../../db/schema/list-items.js";
import { lists } from "../../db/schema/lists.js";
import { shoppingSessions } from "../../db/schema/shopping-sessions.js";
import { users } from "../../db/schema/users.js";
import type { EventBus } from "../../realtime/events.js";
import { publishUpserted, selectItems } from "../items/items.service.js";
import {
  getListMembership,
  lockList,
  requireListPermission,
} from "../lists/membership.js";
import { claimMutation } from "../lists/mutations.js";
import { notifyUser } from "../push/push.service.js";
import type { PushSender } from "../push/webpush.js";
import { recordPurchasesTx } from "./purchases.js";

export interface ShoppingDeps {
  db: Database;
  events: EventBus;
  /** Both needed to push the interruption to the holder; else no push. */
  config?: AppConfig;
  logger?: Logger;
  send?: PushSender;
}

/** A session closed by a transaction, to publish once it commits. */
export interface ClosedSession {
  sessionId: string;
  listId: string;
  reason: SessionEndReason;
  endedBy: string | null;
  deletedItemIds: string[];
}

const SHOP = Permission.Read | Permission.Shop;
const MS_PER_HOUR = 3_600_000;
const MS_PER_DAY = 86_400_000;

/**
 * Takes the lists in charge (docs/list-items.md §7.1): per list a new session
 * (`claimed`), the caller's own one (`own`, from any device), or the session
 * of whoever holds it (`held`). The caller needs `Shop` on every list, or
 * nothing is claimed. The lists are locked in id order, so two claims of the
 * same lists cannot deadlock.
 */
export const claimLists = async (
  deps: ShoppingDeps,
  userId: string,
  input: ClaimInput,
): Promise<ClaimResult[]> => {
  const outcomes = await deps.db.transaction(async (tx) => {
    const sorted = [...input.listIds].sort();
    const byList = new Map<
      string,
      { status: ClaimResult["status"]; sessionId: string }
    >();
    for (const listId of sorted) {
      const { tenantId } = await lockList(tx, listId);
      await requireListPermission(tx, listId, userId, SHOP);

      const [active] = await tx
        .select({ id: shoppingSessions.id, userId: shoppingSessions.userId })
        .from(shoppingSessions)
        .where(
          and(
            eq(shoppingSessions.listId, listId),
            isNull(shoppingSessions.endedAt),
          ),
        )
        .limit(1);

      if (active) {
        const own = active.userId === userId;
        if (own) await touch(tx, userId, [active.id]);
        byList.set(listId, {
          status: own ? "own" : "held",
          sessionId: active.id,
        });
        continue;
      }

      const sessionId = uuidv7();
      await tx.insert(shoppingSessions).values({
        id: sessionId,
        tenantId,
        listId,
        userId,
      });
      byList.set(listId, { status: "claimed", sessionId });
    }
    return byList;
  });

  const sessions = await selectSessions(
    deps.db,
    inArray(
      shoppingSessions.id,
      [...outcomes.values()].map((outcome) => outcome.sessionId),
    ),
  );
  const sessionOf = new Map(sessions.map((s) => [s.id, s]));

  const results: ClaimResult[] = [];
  for (const listId of input.listIds) {
    const outcome = outcomes.get(listId);
    const session = outcome && sessionOf.get(outcome.sessionId);
    // Gone between the commit and the read: ended, or its list deleted.
    if (!outcome || !session) continue;

    if (outcome.status === "held") {
      results.push({ listId, status: "held", session });
      continue;
    }
    if (outcome.status === "claimed") {
      deps.events.publish({ type: "session.started", listId, session });
    }
    results.push({
      listId,
      status: outcome.status,
      session,
      items: await selectItems(deps.db, eq(listItems.listId, listId)),
    });
  }
  return results;
};

/** Best effort: records that the holder is still around. */
export const heartbeat = async (
  deps: ShoppingDeps,
  userId: string,
  input: HeartbeatInput,
): Promise<void> => {
  await touch(deps.db, userId, input.sessionIds);
};

/**
 * "Termina spesa": the holder ends the session, and its checked items go,
 * recorded as bought (§7.3). Queued offline, so a session already ended, or
 * gone, is a no-op.
 */
export const endSession = async (
  deps: ShoppingDeps,
  userId: string,
  input: EndSessionInput,
): Promise<void> => {
  const closed = await deps.db.transaction(async (tx) => {
    if (!(await claimMutation(tx, input.mutationId, userId))) return null;

    const session = await findSession(tx, input.sessionId);
    if (!session) return null;
    if (session.userId !== userId) {
      throw new TRPCError({ code: "FORBIDDEN" });
    }
    await lockList(tx, session.listId);
    return closeSessionTx(tx, input.sessionId, "completed", userId);
  });

  if (closed) publishClosed(deps, [closed]);
};

/**
 * A manager of the list ends someone's session (§7.4). Online only. The
 * holder is told by push; checks of theirs that arrive later still apply.
 */
export const interruptSession = async (
  deps: ShoppingDeps,
  actorId: string,
  input: InterruptSessionInput,
): Promise<ShoppingSession> => {
  const outcome = await deps.db.transaction(async (tx) => {
    const session = await findSession(tx, input.sessionId);
    if (!session) {
      throw new TRPCError({ code: "NOT_FOUND", message: "No such session." });
    }
    const [list] = await tx
      .select({ name: lists.name })
      .from(lists)
      .where(eq(lists.id, session.listId))
      .for("update")
      .limit(1);
    if (!list) throw new TRPCError({ code: "FORBIDDEN" });
    await requireListPermission(
      tx,
      session.listId,
      actorId,
      Permission.Read | Permission.Manage,
    );
    const closed = await closeSessionTx(
      tx,
      input.sessionId,
      "interrupted",
      actorId,
    );
    return { closed, holder: session.userId, listName: list.name };
  });

  const [session] = await selectSessions(
    deps.db,
    eq(shoppingSessions.id, input.sessionId),
  );
  if (!session) {
    throw new TRPCError({ code: "NOT_FOUND", message: "No such session." });
  }

  if (outcome.closed) {
    publishClosed(deps, [outcome.closed]);
    if (outcome.holder !== actorId) {
      void pushInterruption(deps, session, outcome.holder, outcome.listName);
    }
  }
  return session;
};

/**
 * The caller's open sessions, plus those it asks about in whatever state:
 * how a device back online learns that its session was ended (§7.5).
 */
export const mySessions = async (
  deps: ShoppingDeps,
  userId: string,
  input: MySessionsInput,
): Promise<ShoppingSession[]> =>
  selectSessions(
    deps.db,
    and(
      eq(shoppingSessions.userId, userId),
      input.sessionIds.length > 0
        ? or(
            isNull(shoppingSessions.endedAt),
            inArray(shoppingSessions.id, input.sessionIds),
          )
        : isNull(shoppingSessions.endedAt),
    ),
  );

/** Who is shopping the list, if anyone: for "Marco sta facendo la spesa". */
export const activeSession = async (
  deps: ShoppingDeps,
  userId: string,
  listId: string,
): Promise<ShoppingSession | null> => {
  await requireListPermission(deps.db, listId, userId, Permission.Read);
  const [session] = await selectSessions(
    deps.db,
    and(eq(shoppingSessions.listId, listId), isNull(shoppingSessions.endedAt)),
  );
  return session ?? null;
};

/** The open session of each of the lists that has one. */
export const openSessionsByList = async (
  db: Executor,
  listIds: readonly string[],
): Promise<Map<string, ShoppingSession>> => {
  if (listIds.length === 0) return new Map();
  const sessions = await selectSessions(
    db,
    and(
      inArray(shoppingSessions.listId, [...listIds]),
      isNull(shoppingSessions.endedAt),
    ),
  );
  return new Map(sessions.map((session) => [session.listId, session]));
};

/**
 * Checks (puts in the cart) or unchecks an item under the caller's session
 * (§7.2). Queued offline, so the session may have ended meanwhile:
 *
 * | session                 | check            | uncheck |
 * |-------------------------|------------------|---------|
 * | open, the caller's      | checked          | cleared |
 * | ended, the caller's     | item bought      | no-op   |
 * | someone else's          | FORBIDDEN        | FORBIDDEN |
 *
 * A late check records a fact, so it is not refused: it gets the effect the
 * end of the session would have had: bought under it, and off the list. A
 * caller no longer allowed to shop the list, a list or session gone, an item
 * gone: discarded without an error, as the client can do nothing about them.
 *
 * Returns the item as it now is, or null when it is gone or nothing changed.
 */
export const setItemChecked = async (
  deps: ShoppingDeps,
  userId: string,
  input: CheckItemInput,
  checked: boolean,
): Promise<ListItem | null> => {
  const outcome = await deps.db.transaction(
    async (tx): Promise<"upserted" | "deleted" | null> => {
      if (!(await claimMutation(tx, input.mutationId, userId))) return null;

      const [list] = await tx
        .select({ id: lists.id })
        .from(lists)
        .where(eq(lists.id, input.listId))
        .for("update")
        .limit(1);
      if (!list) return null;
      const membership = await getListMembership(tx, input.listId, userId);
      if (!can(membership?.permissions, SHOP)) return null;

      const session = await findSession(tx, input.sessionId);
      if (!session || session.listId !== input.listId) return null;
      if (session.userId !== userId) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Someone else is shopping this list.",
        });
      }

      const item = and(
        eq(listItems.id, input.itemId),
        eq(listItems.listId, input.listId),
      );

      if (session.endedAt !== null) {
        if (!checked) return null;
        const gone = await tx.delete(listItems).where(item).returning();
        await recordPurchasesTx(tx, session.id, gone);
        return gone.length > 0 ? "deleted" : null;
      }

      await touch(tx, userId, [session.id]);
      const updated = await tx
        .update(listItems)
        .set(
          checked
            ? {
                checkedAt: sql`now()`,
                checkedBy: userId,
                checkedSessionId: session.id,
                updatedAt: sql`now()`,
              }
            : {
                checkedAt: null,
                checkedBy: null,
                checkedSessionId: null,
                updatedAt: sql`now()`,
              },
        )
        .where(item)
        .returning({ id: listItems.id });
      return updated.length > 0 ? "upserted" : null;
    },
  );

  if (outcome === "deleted") {
    deps.events.publish({
      type: "item.deleted",
      listId: input.listId,
      itemId: input.itemId,
    });
    return null;
  }
  if (outcome !== "upserted") return null;

  const [item] = await selectItems(deps.db, eq(listItems.id, input.itemId));
  if (item) publishUpserted(deps, [item]);
  return item ?? null;
};

/**
 * Ends the session if still open, with the effects every end has (§7.3): its
 * list's checked items are recorded as bought and deleted. The caller holds
 * the list's lock. Null when the session was already ended, or `stillIdle` no
 * longer holds.
 */
export const closeSessionTx = async (
  tx: Executor,
  sessionId: string,
  reason: SessionEndReason,
  endedBy: string | null,
  stillIdle?: SQL,
): Promise<ClosedSession | null> => {
  const [ended] = await tx
    .update(shoppingSessions)
    .set({ endedAt: sql`now()`, endReason: reason, endedBy })
    .where(
      and(
        eq(shoppingSessions.id, sessionId),
        isNull(shoppingSessions.endedAt),
        stillIdle,
      ),
    )
    .returning({ listId: shoppingSessions.listId });
  if (!ended) return null;

  const deleted = await tx
    .delete(listItems)
    .where(
      and(eq(listItems.listId, ended.listId), isNotNull(listItems.checkedAt)),
    )
    .returning();
  await recordPurchasesTx(tx, sessionId, deleted);

  return {
    sessionId,
    listId: ended.listId,
    reason,
    endedBy,
    deletedItemIds: deleted.map((row) => row.id),
  };
};

/**
 * Ends the open sessions of the user, on one list or on all of them, as
 * `revoked`: they lost `Shop` there, or their account. Locks each list
 * in id order; on a single list the caller may already hold its lock.
 */
export const revokeSessionsTx = async (
  tx: Executor,
  userId: string,
  endedBy: string | null,
  listId?: string,
): Promise<ClosedSession[]> => {
  const open = await tx
    .select({ id: shoppingSessions.id, listId: shoppingSessions.listId })
    .from(shoppingSessions)
    .where(
      and(
        eq(shoppingSessions.userId, userId),
        isNull(shoppingSessions.endedAt),
        listId === undefined ? undefined : eq(shoppingSessions.listId, listId),
      ),
    )
    .orderBy(asc(shoppingSessions.listId));

  const closed: ClosedSession[] = [];
  for (const session of open) {
    await lockList(tx, session.listId);
    const ended = await closeSessionTx(tx, session.id, "revoked", endedBy);
    if (ended) closed.push(ended);
  }
  return closed;
};

/**
 * Ends as `expired` the sessions nothing has heard from for
 * `SHOPPING_SESSION_IDLE_HOURS`, one transaction each. A contact that lands
 * between the scan and the close keeps the session open.
 */
export const expireIdleSessions = async (
  deps: Pick<ShoppingDeps, "db" | "events">,
): Promise<number> => {
  const cutoff = new Date(
    Date.now() - SHOPPING_SESSION_IDLE_HOURS * MS_PER_HOUR,
  );
  const idle = await deps.db
    .select({ id: shoppingSessions.id, listId: shoppingSessions.listId })
    .from(shoppingSessions)
    .where(
      and(
        isNull(shoppingSessions.endedAt),
        lt(shoppingSessions.lastSeenAt, cutoff),
      ),
    );

  let expired = 0;
  for (const session of idle) {
    const closed = await deps.db.transaction(async (tx) => {
      const [list] = await tx
        .select({ id: lists.id })
        .from(lists)
        .where(eq(lists.id, session.listId))
        .for("update")
        .limit(1);
      if (!list) return null;
      return closeSessionTx(
        tx,
        session.id,
        "expired",
        null,
        lt(shoppingSessions.lastSeenAt, cutoff),
      );
    });
    if (closed) {
      publishClosed(deps, [closed]);
      expired += 1;
    }
  }
  return expired;
};

/**
 * Deletes the sessions ended more than `SHOPPING_SESSION_RETENTION_DAYS` ago
 * and, by cascade, what they bought.
 */
export const sweepEndedSessions = async (db: Database): Promise<number> => {
  const cutoff = new Date(
    Date.now() - SHOPPING_SESSION_RETENTION_DAYS * MS_PER_DAY,
  );
  const swept = await db
    .delete(shoppingSessions)
    .where(lt(shoppingSessions.endedAt, cutoff))
    .returning({ id: shoppingSessions.id });
  return swept.length;
};

export const publishClosed = (
  deps: { events: Pick<EventBus, "publish"> },
  closed: readonly ClosedSession[],
): void => {
  for (const session of closed) {
    deps.events.publish({
      type: "session.ended",
      listId: session.listId,
      sessionId: session.sessionId,
      reason: session.reason,
      endedBy: session.endedBy,
    });
    for (const itemId of session.deletedItemIds) {
      deps.events.publish({
        type: "item.deleted",
        listId: session.listId,
        itemId,
      });
    }
  }
};

/** Server time of the holder's last contact, on their open sessions. */
const touch = async (
  db: Executor,
  userId: string,
  sessionIds: readonly string[],
): Promise<void> => {
  if (sessionIds.length === 0) return;
  await db
    .update(shoppingSessions)
    .set({ lastSeenAt: sql`now()` })
    .where(
      and(
        inArray(shoppingSessions.id, [...sessionIds]),
        eq(shoppingSessions.userId, userId),
        isNull(shoppingSessions.endedAt),
      ),
    );
};

const findSession = async (db: Executor, sessionId: string) => {
  const [session] = await db
    .select({
      id: shoppingSessions.id,
      listId: shoppingSessions.listId,
      userId: shoppingSessions.userId,
      endedAt: shoppingSessions.endedAt,
    })
    .from(shoppingSessions)
    .where(eq(shoppingSessions.id, sessionId))
    .limit(1);
  return session ?? null;
};

const enders = alias(users, "enders");

const selectSessions = async (
  db: Executor,
  where: SQL | undefined,
): Promise<ShoppingSession[]> => {
  const rows = await db
    .select({
      id: shoppingSessions.id,
      listId: shoppingSessions.listId,
      userId: shoppingSessions.userId,
      userDisplayName: users.displayName,
      startedAt: shoppingSessions.startedAt,
      lastSeenAt: shoppingSessions.lastSeenAt,
      endedAt: shoppingSessions.endedAt,
      endReason: shoppingSessions.endReason,
      endedBy: shoppingSessions.endedBy,
      endedByDisplayName: enders.displayName,
    })
    .from(shoppingSessions)
    .innerJoin(users, eq(users.id, shoppingSessions.userId))
    .leftJoin(enders, eq(enders.id, shoppingSessions.endedBy))
    .where(where)
    .orderBy(asc(shoppingSessions.startedAt), asc(shoppingSessions.id));
  return rows.map((row) => serializeDates(row));
};

const pushInterruption = async (
  deps: ShoppingDeps,
  session: ShoppingSession,
  holder: string,
  listName: string,
): Promise<void> => {
  const { config, logger } = deps;
  if (!config || !logger) return;
  try {
    await notifyUser(
      { db: deps.db, config, logger, ...(deps.send && { send: deps.send }) },
      holder,
      sessionInterruptedNotification(
        session.id,
        session.endedByDisplayName ?? "",
        listName,
      ),
    );
  } catch (error) {
    logger.error({ error }, "Interruption push failed.");
  }
};
