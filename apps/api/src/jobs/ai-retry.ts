import type { Logger } from "pino";

import type { ResolutionQueue } from "../services/items/resolution-queue.js";

const INTERVAL_MS = 15 * 60 * 1000;

/**
 * Gives recent `failed` items another go at the AI, for when a provider was
 * down or the quota spent (docs/list-items.md §5.3). The first tick runs a
 * full interval after boot: what a restart left `pending` is requeued apart.
 */
export const startAiRetryJob = (
  queue: ResolutionQueue,
  logger: Logger,
): (() => void) => {
  let inFlight = false;
  const tick = (): void => {
    if (inFlight) return;
    inFlight = true;
    queue
      .retryFailed()
      .then((count) => {
        if (count > 0) logger.info({ items: count }, "AI retry queued.");
      })
      .catch((error: unknown) => {
        logger.error({ error }, "AI retry failed.");
      })
      .finally(() => {
        inFlight = false;
      });
  };

  const timer = setInterval(tick, INTERVAL_MS);
  timer.unref();
  return () => clearInterval(timer);
};
