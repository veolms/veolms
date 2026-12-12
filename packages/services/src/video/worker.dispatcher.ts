import type { VideoJobEvent } from "@veolms/contracts";
import type { ServerConfig } from "@veolms/config";
import { enqueueChapterThumbnailJob, type Database } from "@veolms/database";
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
 *
 * Chapter frames (`chapterThumbnails`) have no row yet: this queues a
 * `chapter_thumbnail_jobs` row for the video, which the worker captures as
 * `<destinationPrefix><second>.webp`, as the MediaConvert capture does.
 */
export function createWorkerDispatcher(options: {
  config: ServerConfig;
  logger: FastifyBaseLogger;
  database?: Kysely<Database>;
}): VideoDispatchService {
  const { logger, database } = options;

  async function queueChapterThumbnails(payload: VideoJobEvent): Promise<void> {
    const capture = payload.chapterThumbnails!;
    if (!database || !payload.videoId || !payload.videoKey) {
      // Nothing would ever capture these frames: say so.
      logger.warn(
        {
          videoId: payload.videoId,
          hasDatabase: Boolean(database),
          hasVideoKey: Boolean(payload.videoKey),
        },
        "[video-dispatch:worker] Chapter thumbnails not queued: no database handle, video id or source key",
      );
      return;
    }
    const expected = `public/chapter-thumbnails/${payload.videoId}/`;
    if (capture.destinationPrefix !== expected) {
      // The worker writes to the one prefix the API records keys under.
      logger.warn(
        { videoId: payload.videoId, destination: capture.destinationPrefix },
        "[video-dispatch:worker] Chapter thumbnails for another destination are not supported; writing to the standard one",
      );
    }
    await enqueueChapterThumbnailJob(database, {
      mediaId: payload.videoId,
      sourceKey: payload.videoKey,
      times: capture.times,
    });
    logger.info(
      { videoId: payload.videoId, chapters: capture.times.length },
      "[video-dispatch:worker] Chapter thumbnail capture queued",
    );
  }

  async function dispatch(payload: VideoJobEvent): Promise<void> {
    // A failure to queue throws: the caller logs it (chapter saves go on).
    if (payload.chapterThumbnails) await queueChapterThumbnails(payload);
    if (!database) {
      logger.debug(
        { jobId: payload.jobId },
        "[video-dispatch:worker] No database handle; workers will pick the job up on their next poll",
      );
      return;
    }
    try {
      await sql`select pg_notify(${MEDIA_JOBS_NOTIFY_CHANNEL}, ${payload.jobId ?? payload.videoId ?? ""})`.execute(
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
