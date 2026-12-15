import type { Database } from "@veolms/database";
import type { Kysely } from "kysely";
import type { FastifyBaseLogger } from "fastify";
import * as repo from "./media-job-sweeper.repository.ts";

/**
 * The lease sweeper of the built-in media worker (docs/media-worker-prd.md,
 * "Claim, lease, heartbeat"). A worker renews its job's lease while FFmpeg
 * runs; a job whose lease expired lost its worker (crash, network, kill).
 * The sweeper returns it to the queue, or fails it once its attempts are
 * used up. Clearing `worker_id` fences the lost worker: its status writes
 * are conditioned on `worker_id` + `attempts`.
 */

export const LEASE_LOST_ERROR_CODE = "lease_lost";
/** Workers not seen for this long are removed from the list. */
export const STALE_WORKER_AFTER_MS = 60 * 60 * 1000;
/** With jobs waiting and no heartbeat for this long, the API warns. */
export const NO_WORKER_WARNING_AFTER_MS = 5 * 60 * 1000;

export type ExpiredLeaseDecision = "requeue" | "fail";

/** What to do with a job whose lease expired, by its attempts so far. */
export function decideExpiredLease(job: {
  attempts: number;
  max_attempts: number;
}): ExpiredLeaseDecision {
  return job.attempts < job.max_attempts ? "requeue" : "fail";
}

/** Splits expired jobs into those to requeue and those to fail. */
export function partitionExpiredJobs<
  T extends { attempts: number; max_attempts: number },
>(jobs: readonly T[]): { requeue: T[]; fail: T[] } {
  const requeue: T[] = [];
  const fail: T[] = [];
  for (const job of jobs) {
    (decideExpiredLease(job) === "requeue" ? requeue : fail).push(job);
  }
  return { requeue, fail };
}

/**
 * Whether the API should warn that no worker is running: jobs wait and no
 * worker has been seen for `NO_WORKER_WARNING_AFTER_MS`.
 */
export function shouldWarnNoWorker(
  health: { lastSeenAt: Date | null; queued: number },
  now: Date,
): boolean {
  if (health.queued === 0) return false;
  return (
    !health.lastSeenAt ||
    now.getTime() - health.lastSeenAt.getTime() > NO_WORKER_WARNING_AFTER_MS
  );
}

/**
 * A finished job's files are cleaned this long after its last change: a
 * worker that lost the job notices within one heartbeat (10 s) and stops
 * uploading, so nothing writes there any more.
 */
export const FINISHED_JOB_CLEANUP_AFTER_MS = 10 * 60 * 1000;
/**
 * An output replaced by a re-process is deleted this long after the new
 * one was published, so learners already playing the old one can finish.
 */
export const SUPERSEDED_OUTPUT_GRACE_MS = 24 * 60 * 60 * 1000;

/** The storage calls the cleanup needs. */
export interface MediaCleanupStorage {
  listObjectSizes(prefix: string): Promise<Map<string, number>>;
  deleteObjects(keys: string[]): Promise<void>;
  deletePrefix(prefix: string): Promise<void>;
}

/**
 * The attempt folder (`<vis>/transcoded/<video>/j-<job>/a<n>`) a worker
 * output's master playlist lives in, or null when the path is not one the
 * built-in worker wrote for this video.
 */
export function workerAttemptFolderOf(
  masterPlaylistPath: string,
  videoId: string,
): string | null {
  const key = masterPlaylistPath.split("?")[0]!.replace(/^\/+/u, "");
  const match =
    /^((?:public|protected)\/transcoded\/([^/]+)\/j-[^/]+\/a\d+)\/[^/]+\.m3u8$/u.exec(
      key,
    );
  if (!match || match[2] !== videoId) return null;
  return match[1]!;
}

/** Whether a job's output prefix is the worker's own `j-<job>` folder. */
export function isWorkerJobPrefix(
  outputPrefix: string,
  videoId: string,
  jobId: string,
): boolean {
  const prefix = outputPrefix.replace(/^\/+|\/+$/gu, "");
  return (
    prefix === `public/transcoded/${videoId}/j-${jobId}` ||
    prefix === `protected/transcoded/${videoId}/j-${jobId}`
  );
}

/**
 * Keys under a finished job's folder that nothing plays: everything except
 * the attempt folders a published output still points at.
 */
export function leftoverJobKeys(
  keys: Iterable<string>,
  jobPrefix: string,
  keptFolders: readonly string[],
): string[] {
  const prefix = `${jobPrefix.replace(/\/+$/u, "")}/`;
  const kept = keptFolders.map((folder) => `${folder}/`);
  return [...keys].filter(
    (key) =>
      key.startsWith(prefix) && !kept.some((folder) => key.startsWith(folder)),
  );
}

export interface MediaJobSweepResult {
  videoRequeued: number;
  videoFailed: number;
  imageRequeued: number;
  imageFailed: number;
  chapterJobsRequeued: number;
  chapterJobsFailed: number;
  /** Videos whose captured chapter frames were recorded this tick. */
  chapterFramesRecorded: number;
  workersRemoved: number;
  /** Jobs wait and no worker has been seen recently. */
  noWorker: boolean;
  /** Finished jobs whose after-publish side effects ran this tick. */
  postProcessed: number;
  /** Finished jobs whose unplayed files were removed this tick. */
  jobsCleaned: number;
  /** Replaced outputs (files and row) removed this tick. */
  outputsRemoved: number;
}

/**
 * Runs `handle` for each job, one at a time. A failing job is logged as a
 * warning and never stops the others or throws out of the tick. Returns
 * how many jobs were handled without error.
 */
export async function handleEachJob<T extends { id: string }>(
  jobs: readonly T[],
  handle: (job: T) => Promise<void>,
  logger?: Pick<FastifyBaseLogger, "warn">,
): Promise<number> {
  let handled = 0;
  for (const job of jobs) {
    try {
      await handle(job);
      handled += 1;
    } catch (err) {
      logger?.warn(
        { err, jobId: job.id },
        "[media-job-sweeper] After-publish processing failed",
      );
    }
  }
  return handled;
}

export function createMediaJobSweeper({
  database,
  afterPublish,
  recordChapterFrames,
  storage,
  logger,
}: {
  database: Kysely<Database>;
  /**
   * Removes files nothing plays: what cancelled, failed or killed attempts
   * left, and outputs a re-process replaced. Omitted: files are kept.
   */
  storage?: MediaCleanupStorage;
  /**
   * Runs the after-publish side effects (analytics event, chapters) for a
   * job the worker completed, or one that published before it failed or was
   * cancelled. Omitted: these jobs are left alone.
   */
  afterPublish?: (job: repo.UnprocessedCompletedJob) => Promise<void>;
  /**
   * Records chapter frames the worker wrote (`<second>.webp` of a video)
   * on the lesson chapters, as the MediaConvert webhook does. Omitted:
   * they stay on the job for a sweeper that records them.
   */
  recordChapterFrames?: (
    mediaId: string,
    seconds: readonly number[],
  ) => Promise<void>;
  logger?: Pick<FastifyBaseLogger, "warn">;
}) {
  /** Hands each video's captured frames to `record`; failures go back. */
  async function recordCapturedFrames(
    record: NonNullable<typeof recordChapterFrames>,
  ): Promise<number> {
    let recorded = 0;
    try {
      const captured = await database
        .transaction()
        .execute((trx) => repo.takeCapturedChapterFrames(trx));
      for (const frames of captured) {
        try {
          await record(frames.media_id, frames.seconds);
          recorded += 1;
        } catch (err) {
          logger?.warn(
            { err, chapterJobId: frames.id, mediaId: frames.media_id },
            "[media-job-sweeper] Recording chapter frames failed; trying again next run",
          );
          await repo
            .returnCapturedChapterFrames(database, frames.id, frames.seconds)
            .catch((returnErr: unknown) =>
              logger?.warn(
                { err: returnErr, chapterJobId: frames.id },
                "[media-job-sweeper] Could not hand chapter frames back",
              ),
            );
        }
      }
    } catch (err) {
      logger?.warn(
        { err },
        "[media-job-sweeper] Taking captured chapter frames failed",
      );
    }
    return recorded;
  }

  /** Deletes what a finished job left outside its published output. */
  async function cleanFinishedJob(
    store: MediaCleanupStorage,
    job: repo.FinishedJobToClean,
  ): Promise<void> {
    if (!isWorkerJobPrefix(job.output_prefix, job.video_id, job.id)) return;
    const outputs = await repo.listVideoOutputs(database, job.video_id);
    const kept = outputs
      .map((output) =>
        workerAttemptFolderOf(output.master_playlist_path, job.video_id),
      )
      .filter((folder): folder is string => folder !== null);
    const prefix = `${job.output_prefix.replace(/\/+$/u, "")}/`;
    const keys = await store.listObjectSizes(prefix);
    const leftovers = leftoverJobKeys(keys.keys(), prefix, kept);
    for (let start = 0; start < leftovers.length; start += 1000) {
      await store.deleteObjects(leftovers.slice(start, start + 1000));
    }
  }

  /** Deletes an output a newer one replaced: its folder, then its row. */
  async function removeSupersededOutput(
    store: MediaCleanupStorage,
    output: repo.SupersededOutput,
  ): Promise<boolean> {
    const folder = workerAttemptFolderOf(
      output.master_playlist_path,
      output.video_id,
    );
    if (!folder) return false;
    // Never the folder the newest output plays from.
    const [newest] = await repo.listVideoOutputs(database, output.video_id);
    if (
      newest &&
      workerAttemptFolderOf(newest.master_playlist_path, output.video_id) ===
        folder
    ) {
      await repo.deleteVideoOutput(database, output.id);
      return true;
    }
    await store.deletePrefix(`${folder}/`);
    await repo.deleteVideoOutput(database, output.id);
    return true;
  }

  async function cleanStorage(
    store: MediaCleanupStorage,
    now: Date,
  ): Promise<{ jobsCleaned: number; outputsRemoved: number }> {
    let jobsCleaned = 0;
    let outputsRemoved = 0;
    try {
      const jobs = await database
        .transaction()
        .execute((trx) =>
          repo.claimFinishedJobsToClean(
            trx,
            new Date(now.getTime() - FINISHED_JOB_CLEANUP_AFTER_MS),
            now,
          ),
        );
      for (const job of jobs) {
        try {
          await cleanFinishedJob(store, job);
          jobsCleaned += 1;
        } catch (err) {
          logger?.warn(
            { err, jobId: job.id },
            "[media-job-sweeper] Removing a finished job's leftover files failed",
          );
          await repo.releaseJobToClean(database, job.id).catch(() => {});
        }
      }
      const superseded = await repo.findSupersededWorkerOutputs(
        database,
        new Date(now.getTime() - SUPERSEDED_OUTPUT_GRACE_MS),
      );
      for (const output of superseded) {
        try {
          if (await removeSupersededOutput(store, output)) outputsRemoved += 1;
        } catch (err) {
          logger?.warn(
            { err, outputId: output.id, mediaId: output.video_id },
            "[media-job-sweeper] Removing a replaced output failed",
          );
        }
      }
    } catch (err) {
      logger?.warn({ err }, "[media-job-sweeper] Storage cleanup failed");
    }
    return { jobsCleaned, outputsRemoved };
  }

  async function sweep(now = new Date()): Promise<MediaJobSweepResult> {
    const video = await database.transaction().execute(async (trx) => {
      const expired = await repo.lockExpiredVideoJobs(trx, now);
      const { requeue, fail } = partitionExpiredJobs(expired);
      await repo.requeueVideoJobs(
        trx,
        requeue.map((job) => job.id),
      );
      await repo.failVideoJobs(
        trx,
        fail.map((job) => job.id),
        LEASE_LOST_ERROR_CODE,
      );
      // Audio lessons keep playing their original file, so only videos
      // are marked failed (and never one that is already ready).
      await repo.markVideoAssetsFailed(
        trx,
        fail.filter((job) => job.kind === "video").map((job) => job.video_id),
      );
      return { requeued: requeue.length, failed: fail.length };
    });

    // An image is ready from upload; its variants job failing changes
    // nothing for it.
    const image = await database.transaction().execute(async (trx) => {
      const expired = await repo.lockExpiredImageJobs(trx, now);
      const { requeue, fail } = partitionExpiredJobs(expired);
      await repo.requeueImageJobs(
        trx,
        requeue.map((job) => job.id),
      );
      await repo.failImageJobs(
        trx,
        fail.map((job) => job.id),
        LEASE_LOST_ERROR_CODE,
      );
      return { requeued: requeue.length, failed: fail.length };
    });

    const chapters = await database.transaction().execute(async (trx) => {
      const expired = await repo.lockExpiredChapterThumbnailJobs(trx, now);
      const { requeue, fail } = partitionExpiredJobs(expired);
      await repo.requeueChapterThumbnailJobs(
        trx,
        requeue.map((job) => job.id),
      );
      await repo.failChapterThumbnailJobs(
        trx,
        fail.map((job) => job.id),
        LEASE_LOST_ERROR_CODE,
      );
      return { requeued: requeue.length, failed: fail };
    });
    for (const job of chapters.failed) {
      // Thumbnails are decorative; the chapters stay without a frame.
      logger?.warn(
        { chapterJobId: job.id, mediaId: job.media_id },
        "[media-job-sweeper] Chapter frames failed: the media worker stopped renewing its lease",
      );
    }

    const workersRemoved = await repo.deleteStaleMediaWorkers(
      database,
      new Date(now.getTime() - STALE_WORKER_AFTER_MS),
    );
    const health = await repo.readMediaWorkerHealth(database);

    let postProcessed = 0;
    if (afterPublish) {
      try {
        const claimed = await database
          .transaction()
          .execute((trx) => repo.claimUnprocessedCompletedJobs(trx, now));
        postProcessed = await handleEachJob(claimed, afterPublish, logger);
      } catch (err) {
        logger?.warn(
          { err },
          "[media-job-sweeper] Claiming completed jobs failed",
        );
      }
    }

    const chapterFramesRecorded = recordChapterFrames
      ? await recordCapturedFrames(recordChapterFrames)
      : 0;

    const cleanup = storage
      ? await cleanStorage(storage, now)
      : { jobsCleaned: 0, outputsRemoved: 0 };

    return {
      videoRequeued: video.requeued,
      videoFailed: video.failed,
      imageRequeued: image.requeued,
      imageFailed: image.failed,
      chapterJobsRequeued: chapters.requeued,
      chapterJobsFailed: chapters.failed.length,
      chapterFramesRecorded,
      workersRemoved,
      noWorker: shouldWarnNoWorker(health, now),
      postProcessed,
      ...cleanup,
    };
  }

  return { sweep };
}
