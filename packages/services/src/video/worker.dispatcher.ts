import type { VideoJobEvent } from "@veolms/contracts";
import type { ServerConfig } from "@veolms/config";
import type { Database } from "@veolms/database";
import type { FastifyBaseLogger } from "fastify";
import { sql, type Kysely } from "kysely";
import type { VideoDispatchService } from "./types.ts";

/** The Postgres channel the built-in media workers LISTEN on. */
export const MEDIA_JOBS_NOTIFY_CHANNEL = "veolms_media_jobs";

/**
 * Strategy 4: the built-in media worker (`apps/media-worker`).
 *
 * Postgres is the queue: the API has already written the `video_jobs` (or
 * `image_jobs`) row before dispatching, and any running worker claims it
 * with `FOR UPDATE SKIP LOCKED`. Dispatch only wakes the workers up with
 * `NOTIFY veolms_media_jobs`; they also poll, so a lost notification (or
 * no database handle, e.g. a CLI) only delays the job by one poll interval.
 * A cancellation needs no call: the worker's fenced status writes see the
 * job is no longer theirs. See docs/media-worker-prd.md.
 */
export function createWorkerDispatcher(options: {
  config: ServerConfig;
  logger: FastifyBaseLogger;
  database?: Kysely<Database>;
}): VideoDispatchService {
  const { logger, database } = options;

  async function dispatch(payload: VideoJobEvent): Promise<void> {
    if (!database) {
      logger.debug(
        { jobId: payload.jobId },
        "[video-dispatch:worker] No database handle; workers will pick the job up on their next poll",
      );
      return;
    }
    try {
      await sql`select pg_notify(${MEDIA_JOBS_NOTIFY_CHANNEL}, ${payload.jobId ?? ""})`.execute(
        database,
      );
    } catch (error) {
      // The row is already queued; the next poll finds it.
      logger.warn(
        { err: error, jobId: payload.jobId },
        "[video-dispatch:worker] NOTIFY failed; workers will pick the job up on their next poll",
      );
    }
  }

  return { dispatch };
}
