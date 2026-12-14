import { createAuth } from "./auth.js";
import { loadConfig } from "./config/env.js";
import type { AppServices } from "./context.js";
import { createDatabase } from "./db/client.js";
import { runMigrations } from "./db/migrate.js";
import { startAiRetryJob } from "./jobs/ai-retry.js";
import { startCleanupJob } from "./jobs/cleanup.js";
import { startShoppingExpiryJob } from "./jobs/shopping-expiry.js";
import { createLogger } from "./logger.js";
import { createChatResolver } from "./services/ai/resolver.js";
import { createResolutionQueue } from "./services/items/resolution-queue.js";
import { createAdminNotifier } from "./services/notifications/admin-notifier.js";
import { createAppLimits } from "./server/rate-limit.js";
import { buildServer } from "./server/server.js";
import { nullEventBus } from "./realtime/events.js";
import { createRealtime } from "./realtime/io.js";

const SHUTDOWN_TIMEOUT_MS = 8_000;

const main = async (): Promise<void> => {
  const config = loadConfig();
  const logger = createLogger(config);
  const { db, close: closeDb } = createDatabase(config, logger);
  await runMigrations(db, logger);
  const limits = createAppLimits();
  const notifier = createAdminNotifier({ db, config, logger });
  const services: AppServices = {
    config,
    db,
    logger,
    limits,
    notifier,
    auth: createAuth(db, config, {
      onSessionDeleted: (sessionId) => {
        services.events.disconnectSession(sessionId);
      },
    }),
    events: nullEventBus,
    resolution: null,
  };
  if (config.ai) {
    services.resolution = createResolutionQueue({
      deps: services,
      resolver: createChatResolver({
        providers: config.ai.providers,
        logger: logger.child({ module: "ai" }),
      }),
      logger,
    });
  } else {
    logger.info("No AI provider configured: unresolved items stay failed.");
  }
  const app = await buildServer(services);
  await app.ready();

  const realtime = createRealtime(app.server, services);
  services.events = realtime.bus;

  const stopCleanup = startCleanupJob(db, logger);
  const stopShoppingExpiry = startShoppingExpiryJob(services, logger);
  const resolution = services.resolution;
  const stopAiRetry = resolution
    ? startAiRetryJob(resolution, logger)
    : () => undefined;
  if (resolution) {
    const requeued = await resolution.requeuePending();
    if (requeued > 0)
      logger.info({ items: requeued }, "Pending items requeued.");
  }
  await app.listen({ port: config.PORT, host: config.HOST });
  logger.info({ port: config.PORT }, "pantry-api listening.");

  let shuttingDown = false;

  const shutdown = async (signal: NodeJS.Signals): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;

    const watchdog = setTimeout(() => {
      logger.fatal({ signal }, "Shutdown timed out, forcing exit");
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    watchdog.unref();

    try {
      logger.info({ signal }, "Shutting down.");
      await stopCleanup();
      stopAiRetry();
      stopShoppingExpiry();
      await resolution?.stop();
      await notifier.stop();
      limits.stop();
      await realtime.close();
      await app.close();
      await closeDb();
    } catch (error) {
      logger.error({ error }, "Forced shut down");
      process.exitCode = 1;
    } finally {
      clearTimeout(watchdog);
    }
  };

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => void shutdown(signal));
  }
};

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
