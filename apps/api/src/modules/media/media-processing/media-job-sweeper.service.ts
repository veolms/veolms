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

export interface MediaJobSweepResult {
  videoRequeued: number;
  videoFailed: number;
  imageRequeued: number;
  imageFailed: number;
  workersRemoved: number;
  /** Jobs wait and no worker has been seen recently. */
  noWorker: boolean;
  /** Completed jobs whose after-publish side effects ran this tick. */
  postProcessed: number;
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
  logger,
}: {
  database: Kysely<Database>;
  /**
   * Runs the after-publish side effects (analytics event, chapters) for a
   * job the worker completed. Omitted: completed jobs are left alone.
   */
  afterPublish?: (job: repo.UnprocessedCompletedJob) => Promise<void>;
  logger?: Pick<FastifyBaseLogger, "warn">;
}) {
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

    return {
      videoRequeued: video.requeued,
      videoFailed: video.failed,
      imageRequeued: image.requeued,
      imageFailed: image.failed,
      workersRemoved,
      noWorker: shouldWarnNoWorker(health, now),
      postProcessed,
    };
  }

  return { sweep };
}
