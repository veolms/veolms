import { parseWorkerConfig } from "./config.ts";
import { createLogger } from "./logger.ts";
import { startMediaWorker } from "./worker.ts";

/**
 * VeoLMS media worker: claims video/audio/image jobs from Postgres and
 * processes them with FFmpeg and sharp. See README.md and
 * docs/media-worker-prd.md.
 */

const logger = createLogger({ service: "veolms-media-worker" });

process.on("unhandledRejection", (reason) => {
  logger.error("Unhandled rejection", { err: reason });
});

try {
  const config = parseWorkerConfig();
  const worker = await startMediaWorker(config, logger);

  let signals = 0;
  const onSignal = (signal: NodeJS.Signals) => {
    signals += 1;
    if (signals > 1) {
      logger.warn("Second signal: exiting now", { signal });
      process.exit(1);
    }
    worker
      .stop(signal)
      .then(() => process.exit(0))
      .catch((error: unknown) => {
        logger.error("Shutdown failed", { err: error });
        process.exit(1);
      });
  };
  process.on("SIGTERM", onSignal);
  process.on("SIGINT", onSignal);
} catch (error) {
  logger.error("Media worker could not start", { err: error });
  process.exit(1);
}
