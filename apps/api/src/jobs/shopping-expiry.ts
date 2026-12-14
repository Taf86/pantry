import type { Logger } from "pino";

import type { Database } from "../db/client.js";
import type { EventBus } from "../realtime/events.js";
import { expireIdleSessions } from "../services/shopping/shopping.service.js";

const INTERVAL_MS = 10 * 60 * 1000;

/**
 * Ends the shopping sessions nothing has heard from for
 * `SHOPPING_SESSION_IDLE_HOURS`, freeing their lists (docs/list-items.md
 * §7.4). The events bus is read at every tick: it is swapped in after boot.
 */
export const startShoppingExpiryJob = (
  deps: { db: Database; events: EventBus },
  logger: Logger,
): (() => void) => {
  let inFlight = false;
  const tick = (): void => {
    if (inFlight) return;
    inFlight = true;
    expireIdleSessions(deps)
      .then((count) => {
        if (count > 0) logger.info({ sessions: count }, "Shopping expired.");
      })
      .catch((error: unknown) => {
        logger.error({ error }, "Shopping expiry failed.");
      })
      .finally(() => {
        inFlight = false;
      });
  };

  tick();
  const timer = setInterval(tick, INTERVAL_MS);
  timer.unref();
  return () => clearInterval(timer);
};
