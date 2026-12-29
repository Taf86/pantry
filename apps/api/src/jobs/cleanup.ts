import { AI_USAGE_RETENTION_DAYS } from "@pantry/shared";
import { lt, sql } from "drizzle-orm";
import type { Logger } from "pino";

import type { Database } from "../db/client.js";
import { aiUsage } from "../db/schema/ai-usage.js";
import { sessions } from "../db/schema/sessions.js";
import { sweepStaleInvites } from "../services/admin/invites.service.js";
import {
  sweepDecidedRequests,
  sweepStalePendingRequests,
} from "../services/admin/requests.service.js";
import { sweepAppliedMutations } from "../services/lists/mutations.js";
import { sweepStalePushSubscriptions } from "../services/push/push.service.js";
import { sweepEndedSessions } from "../services/shopping/shopping.service.js";

const INTERVAL_MS = 6 * 60 * 60 * 1000;

const sweepExpiredSessions = async (db: Database): Promise<number> => {
  const expired = await db
    .delete(sessions)
    .where(lt(sessions.expiresAt, new Date()))
    .returning({ id: sessions.id });
  return expired.length;
};

const sweepStaleAiUsage = async (db: Database): Promise<number> => {
  const stale = await db
    .delete(aiUsage)
    .where(
      lt(
        aiUsage.day,
        sql`(now() at time zone 'utc')::date - ${AI_USAGE_RETENTION_DAYS}::int`,
      ),
    )
    .returning({ tenantId: aiUsage.tenantId });
  return stale.length;
};

/** Run in this order, each under the name its count is logged with. */
const SWEEPS: [name: string, sweep: (db: Database) => Promise<number>][] = [
  ["mutations", sweepAppliedMutations],
  ["sessions", sweepExpiredSessions],
  ["invites", sweepStaleInvites],
  ["expiredRequests", sweepStalePendingRequests],
  ["requests", sweepDecidedRequests],
  ["pushSubscriptions", sweepStalePushSubscriptions],
  ["shoppingSessions", sweepEndedSessions],
  ["aiUsage", sweepStaleAiUsage],
];

/** A sweep that fails is logged and skipped: the others still run. */
const runCleanup = async (db: Database, logger: Logger): Promise<void> => {
  const swept: Record<string, number> = {};
  const failed: string[] = [];

  for (const [name, sweep] of SWEEPS) {
    try {
      swept[name] = await sweep(db);
    } catch (error) {
      failed.push(name);
      logger.error({ error, sweep: name }, "Cleanup sweep failed.");
    }
  }

  if (failed.length > 0) {
    logger.warn({ ...swept, failed }, "Cleanup completed with failures.");
  } else {
    logger.info(swept, "Cleanup completed.");
  }
};

const withTimeout = async (
  promise: Promise<void>,
  ms: number,
): Promise<boolean> => {
  const timeout = new Promise<false>((resolve) => {
    setTimeout(() => resolve(false), ms).unref();
  });
  return Promise.race([promise.then(() => true), timeout]);
};

export const startCleanupJob = (
  db: Database,
  logger: Logger,
): (() => Promise<void>) => {
  let inFlight: Promise<void> | null = null;
  const tick = (): void => {
    if (inFlight !== null) {
      logger.warn("Cleanup running, tick skipped.");
      return;
    }
    inFlight = runCleanup(db, logger)
      .catch((error: unknown) => {
        logger.error({ error }, "Cleanup failed.");
      })
      .finally(() => {
        inFlight = null;
      });
  };

  tick();
  const timer = setInterval(tick, INTERVAL_MS);
  timer.unref();

  return async () => {
    clearInterval(timer);
    if (inFlight === null) return;
    const completed = await withTimeout(inFlight, 5_000);
    if (!completed) {
      logger.warn("Shutdown: cleanup not completed within timeout");
    }
  };
};
