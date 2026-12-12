import type { Database } from "@veolms/database";
import { sql, type Kysely, type Transaction } from "kysely";

/**
 * Persistence for the lease sweeper of the built-in media worker: jobs
 * whose worker stopped renewing its lease, and stale worker heartbeats.
 */

/** At most this many expired jobs are handled per run and table. */
const SWEEP_BATCH = 200;

export interface ExpiredVideoJob {
  id: string;
  video_id: string;
  kind: "video" | "audio";
  attempts: number;
  max_attempts: number;
}

/** Running video/audio jobs whose lease has expired, locked for this run. */
export async function lockExpiredVideoJobs(
  trx: Transaction<Database>,
  now: Date,
): Promise<ExpiredVideoJob[]> {
  return await trx
    .selectFrom("video_jobs")
    .select(["id", "video_id", "kind", "attempts", "max_attempts"])
    .where("status", "in", ["provisioning", "processing"])
    .where("lease_expires_at", "<", now)
    .orderBy("lease_expires_at", "asc")
    .limit(SWEEP_BATCH)
    .forUpdate()
    .skipLocked()
    .execute();
}

/** Back to the queue: no worker, no lease; unfinished renditions pending. */
export async function requeueVideoJobs(
  trx: Transaction<Database>,
  jobIds: string[],
): Promise<void> {
  if (jobIds.length === 0) return;
  await trx
    .updateTable("video_jobs")
    .set({
      status: "queued",
      worker_id: null,
      lease_expires_at: null,
      heartbeat_at: null,
      stage: null,
      updated_at: new Date(),
    })
    .where("id", "in", jobIds)
    .execute();
  await trx
    .updateTable("video_renditions")
    .set({ status: "pending", updated_at: new Date() })
    .where("job_id", "in", jobIds)
    .where("status", "=", "processing")
    .execute();
}

export async function failVideoJobs(
  trx: Transaction<Database>,
  jobIds: string[],
  errorCode: string,
): Promise<void> {
  if (jobIds.length === 0) return;
  const now = new Date();
  await trx
    .updateTable("video_jobs")
    .set({
      status: "failed",
      error_code: errorCode,
      error_message: "The media worker stopped renewing its lease.",
      failed_at: now,
      worker_id: null,
      lease_expires_at: null,
      stage: null,
      updated_at: now,
    })
    .where("id", "in", jobIds)
    .execute();
  await trx
    .updateTable("video_renditions")
    .set({ status: "failed", error_code: errorCode, updated_at: now })
    .where("job_id", "in", jobIds)
    .where("status", "in", ["pending", "processing"])
    .execute();
}

/**
 * Marks videos failed after their job failed, except a video that is
 * already ready (a re-process failed: the current output stays playable).
 */
export async function markVideoAssetsFailed(
  trx: Transaction<Database>,
  mediaIds: string[],
): Promise<void> {
  if (mediaIds.length === 0) return;
  await trx
    .updateTable("media_assets")
    .set({ status: "failed", updated_at: new Date() })
    .where("id", "in", mediaIds)
    .where("type", "=", "video")
    .where("status", "!=", "ready")
    .execute();
}

export interface ExpiredImageJob {
  id: string;
  media_id: string;
  attempts: number;
  max_attempts: number;
}

export async function lockExpiredImageJobs(
  trx: Transaction<Database>,
  now: Date,
): Promise<ExpiredImageJob[]> {
  return await trx
    .selectFrom("image_jobs")
    .select(["id", "media_id", "attempts", "max_attempts"])
    .where("status", "=", "processing")
    .where("lease_expires_at", "<", now)
    .orderBy("lease_expires_at", "asc")
    .limit(SWEEP_BATCH)
    .forUpdate()
    .skipLocked()
    .execute();
}

export async function requeueImageJobs(
  trx: Transaction<Database>,
  jobIds: string[],
): Promise<void> {
  if (jobIds.length === 0) return;
  await trx
    .updateTable("image_jobs")
    .set({
      status: "queued",
      worker_id: null,
      lease_expires_at: null,
      updated_at: new Date(),
    })
    .where("id", "in", jobIds)
    .execute();
}

export async function failImageJobs(
  trx: Transaction<Database>,
  jobIds: string[],
  errorCode: string,
): Promise<void> {
  if (jobIds.length === 0) return;
  await trx
    .updateTable("image_jobs")
    .set({
      status: "failed",
      error_message: errorCode,
      worker_id: null,
      lease_expires_at: null,
      updated_at: new Date(),
    })
    .where("id", "in", jobIds)
    .execute();
}

/** Forgets workers not seen since `before`. */
export async function deleteStaleMediaWorkers(
  database: Kysely<Database>,
  before: Date,
): Promise<number> {
  const result = await database
    .deleteFrom("media_workers")
    .where("last_seen_at", "<", before)
    .executeTakeFirst();
  return Number(result.numDeletedRows);
}

/** The latest worker heartbeat and how many video/audio jobs wait. */
export async function readMediaWorkerHealth(
  database: Kysely<Database>,
): Promise<{ lastSeenAt: Date | null; queued: number }> {
  const [worker, queue] = await Promise.all([
    database
      .selectFrom("media_workers")
      .select(sql<Date | null>`max(last_seen_at)`.as("last_seen_at"))
      .executeTakeFirst(),
    database
      .selectFrom("video_jobs")
      .select(sql<string>`count(*)`.as("queued"))
      .where("status", "=", "queued")
      .executeTakeFirst(),
  ]);
  return {
    lastSeenAt: worker?.last_seen_at ? new Date(worker.last_seen_at) : null,
    queued: Number(queue?.queued ?? 0),
  };
}

/** At most this many completed jobs are post-processed per run. */
const POST_PROCESS_BATCH = 20;

export interface UnprocessedCompletedJob {
  id: string;
  video_id: string;
  output_prefix: string | null;
}

/** Whether `video_outputs.master_playlist_path` is under the job's folder. */
const outputIsOfJob = sql<boolean>`starts_with(
  ltrim(video_outputs.master_playlist_path, '/'),
  ltrim(video_jobs.output_prefix, '/') || '/'
)`;

/**
 * Finished worker video jobs whose after-publish side effects have not run,
 * locked for this transaction and marked processed: another API server
 * skips them, and a failure afterwards is not retried forever. A job counts
 * when it completed, or when it failed or was cancelled after publishing an
 * output of its own (`first_ready`), which learners play.
 */
export async function claimUnprocessedCompletedJobs(
  trx: Transaction<Database>,
  now: Date,
): Promise<UnprocessedCompletedJob[]> {
  const unprocessed = trx
    .selectFrom("video_jobs")
    .select(["id", "video_id", "output_prefix"])
    .where("kind", "=", "video")
    .where("profile_snapshot", "is not", null)
    .where("post_processed_at", "is", null)
    .orderBy("updated_at", "asc")
    .limit(POST_PROCESS_BATCH)
    .forUpdate()
    .skipLocked();
  // Two queries: the first keeps using the partial index on completed jobs.
  const completed = await unprocessed
    .where("status", "=", "completed")
    .execute();
  const published = await unprocessed
    .where("status", "in", ["failed", "cancelled"])
    .where(({ exists, selectFrom }) =>
      exists(
        selectFrom("video_outputs")
          .select(sql`1`.as("one"))
          .whereRef("video_outputs.video_id", "=", "video_jobs.video_id")
          .where(outputIsOfJob),
      ),
    )
    .execute();
  const jobs = [...completed, ...published];
  if (jobs.length === 0) return jobs;
  await trx
    .updateTable("video_jobs")
    .set({ post_processed_at: now })
    .where(
      "id",
      "in",
      jobs.map((job) => job.id),
    )
    .execute();
  return jobs;
}

/**
 * Whether this job published the video first: no other job of the video was
 * post-processed before it was queued, and the video's oldest output is one
 * of its own. A re-process (also of a MediaConvert output) is neither.
 */
export async function isFirstPublication(
  database: Kysely<Database>,
  job: UnprocessedCompletedJob,
): Promise<boolean> {
  const earlier = await database
    .selectFrom("video_jobs")
    .innerJoin(
      "video_jobs as current",
      "current.video_id",
      "video_jobs.video_id",
    )
    .select("video_jobs.id")
    .where("current.id", "=", job.id)
    .whereRef("video_jobs.created_at", "<", "current.created_at")
    .where("video_jobs.post_processed_at", "is not", null)
    .limit(1)
    .executeTakeFirst();
  if (earlier) return false;
  const oldest = await database
    .selectFrom("video_outputs")
    .select("master_playlist_path")
    .where("video_id", "=", job.video_id)
    .orderBy("created_at", "asc")
    .limit(1)
    .executeTakeFirst();
  if (!oldest || !job.output_prefix) return false;
  const trim = (path: string) => path.replace(/^\/+/u, "");
  return trim(oldest.master_playlist_path).startsWith(
    `${trim(job.output_prefix).replace(/\/+$/u, "")}/`,
  );
}

/** At most this many finished jobs or old outputs are cleaned per run. */
const CLEANUP_BATCH = 10;

export interface FinishedJobToClean {
  id: string;
  video_id: string;
  output_prefix: string;
}

/**
 * Finished worker jobs (completed, failed, cancelled) last changed before
 * `before` whose leftover files were not cleaned yet, marked cleaned in
 * this transaction so another API server skips them. A cleanup that fails
 * afterwards hands them back with `releaseJobsToClean`.
 */
export async function claimFinishedJobsToClean(
  trx: Transaction<Database>,
  before: Date,
  now: Date,
): Promise<FinishedJobToClean[]> {
  const rows = await trx
    .selectFrom("video_jobs")
    .select(["id", "video_id", "output_prefix"])
    .where("profile_snapshot", "is not", null)
    .where("status", "in", ["completed", "failed", "cancelled"])
    .where("storage_cleaned_at", "is", null)
    .where("output_prefix", "is not", null)
    .where("updated_at", "<", before)
    .orderBy("updated_at", "asc")
    .limit(CLEANUP_BATCH)
    .forUpdate()
    .skipLocked()
    .execute();
  const jobs = rows.filter(
    (row): row is FinishedJobToClean => typeof row.output_prefix === "string",
  );
  if (jobs.length === 0) return jobs;
  await trx
    .updateTable("video_jobs")
    .set({ storage_cleaned_at: now })
    .where(
      "id",
      "in",
      jobs.map((job) => job.id),
    )
    .execute();
  return jobs;
}

/** Hands a job back for the next run after its cleanup failed. */
export async function releaseJobToClean(
  database: Kysely<Database>,
  jobId: string,
): Promise<void> {
  await database
    .updateTable("video_jobs")
    .set({ storage_cleaned_at: null })
    .where("id", "=", jobId)
    .execute();
}

/** Every published output of a video, newest first. */
export async function listVideoOutputs(
  database: Kysely<Database>,
  videoId: string,
): Promise<{ id: string; master_playlist_path: string; created_at: Date }[]> {
  return database
    .selectFrom("video_outputs")
    .select(["id", "master_playlist_path", "created_at"])
    .where("video_id", "=", videoId)
    .orderBy("created_at", "desc")
    .orderBy("id", "desc")
    .execute();
}

export interface SupersededOutput {
  id: string;
  video_id: string;
  master_playlist_path: string;
}

/**
 * Worker-made outputs (under `/transcoded/<video>/j-`) that a newer output
 * of the same video replaced before `before`: learners still playing the
 * old one have had that long to finish.
 */
export async function findSupersededWorkerOutputs(
  database: Kysely<Database>,
  before: Date,
): Promise<SupersededOutput[]> {
  return (
    database
      .selectFrom("video_outputs as old")
      .select(["old.id", "old.video_id", "old.master_playlist_path"])
      // Only paths the worker writes: <vis>/transcoded/<video>/j-<job>/a<n>/x.m3u8
      .where(
        sql<boolean>`old.master_playlist_path ~ ${"^/?(public|protected)/transcoded/[^/]+/j-[^/]+/a[0-9]+/[^/?]+[.]m3u8([?].*)?$"}`,
      )
      .where(({ exists, selectFrom }) =>
        exists(
          selectFrom("video_outputs as newer")
            .select(sql`1`.as("one"))
            .whereRef("newer.video_id", "=", "old.video_id")
            .whereRef("newer.created_at", ">", "old.created_at")
            .where("newer.created_at", "<", before),
        ),
      )
      .orderBy("old.created_at", "asc")
      .limit(CLEANUP_BATCH)
      .execute()
  );
}

export async function deleteVideoOutput(
  database: Kysely<Database>,
  outputId: string,
): Promise<void> {
  await database
    .deleteFrom("video_outputs")
    .where("id", "=", outputId)
    .execute();
}

export interface ExpiredChapterThumbnailJob {
  id: string;
  media_id: string;
  attempts: number;
  max_attempts: number;
}

/** Running chapter-frame jobs whose lease expired, locked for this run. */
export async function lockExpiredChapterThumbnailJobs(
  trx: Transaction<Database>,
  now: Date,
): Promise<ExpiredChapterThumbnailJob[]> {
  return await trx
    .selectFrom("chapter_thumbnail_jobs")
    .select(["id", "media_id", "attempts", "max_attempts"])
    .where("status", "=", "processing")
    .where("lease_expires_at", "<", now)
    .orderBy("lease_expires_at", "asc")
    .limit(SWEEP_BATCH)
    .forUpdate()
    .skipLocked()
    .execute();
}

export async function requeueChapterThumbnailJobs(
  trx: Transaction<Database>,
  jobIds: string[],
): Promise<void> {
  if (jobIds.length === 0) return;
  await trx
    .updateTable("chapter_thumbnail_jobs")
    .set({
      status: "queued",
      worker_id: null,
      lease_expires_at: null,
      updated_at: new Date(),
    })
    .where("id", "in", jobIds)
    .execute();
}

export async function failChapterThumbnailJobs(
  trx: Transaction<Database>,
  jobIds: string[],
  errorCode: string,
): Promise<void> {
  if (jobIds.length === 0) return;
  await trx
    .updateTable("chapter_thumbnail_jobs")
    .set({
      status: "failed",
      error_message: errorCode,
      worker_id: null,
      lease_expires_at: null,
      updated_at: new Date(),
    })
    .where("id", "in", jobIds)
    .execute();
}

/** At most this many videos' captured chapter frames are recorded per run. */
const CAPTURED_FRAMES_BATCH = 50;

export interface CapturedChapterFrames {
  id: string;
  media_id: string;
  seconds: number[];
}

/**
 * Chapter frames the worker wrote that are not recorded on the chapters
 * yet, taken off the jobs in this transaction so another API server skips
 * them. A recording that fails afterwards hands them back with
 * `returnCapturedChapterFrames`.
 */
export async function takeCapturedChapterFrames(
  trx: Transaction<Database>,
): Promise<CapturedChapterFrames[]> {
  const rows = await trx
    .selectFrom("chapter_thumbnail_jobs")
    .select(["id", "media_id", "captured_times"])
    .where(sql<boolean>`cardinality(captured_times) > 0`)
    .orderBy("updated_at", "asc")
    .limit(CAPTURED_FRAMES_BATCH)
    .forUpdate()
    .skipLocked()
    .execute();
  if (rows.length === 0) return [];
  await trx
    .updateTable("chapter_thumbnail_jobs")
    .set({ captured_times: sql<number[]>`'{}'::integer[]` })
    .where(
      "id",
      "in",
      rows.map((row) => row.id),
    )
    .execute();
  return rows.map((row) => ({
    id: row.id,
    media_id: row.media_id,
    seconds: row.captured_times,
  }));
}

/** Puts frames whose recording failed back, for the next run. */
export async function returnCapturedChapterFrames(
  database: Kysely<Database>,
  jobId: string,
  seconds: readonly number[],
): Promise<void> {
  await database
    .updateTable("chapter_thumbnail_jobs")
    .set({
      captured_times: sql<number[]>`array(
        select distinct t from unnest(captured_times || ${[...seconds]}::integer[]) as t order by t
      )`,
    })
    .where("id", "=", jobId)
    .execute();
}
