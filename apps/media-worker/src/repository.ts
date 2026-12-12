import { sql, type Kysely, type Selectable } from "kysely";
import type {
  ChapterThumbnailJobTable,
  Database,
  ImageJobTable,
  Json,
  VideoJobTable,
} from "@veolms/database";
import {
  resolveMediaProcessingSettings,
  type MediaJobErrorCode,
  type MediaJobStage,
  type MediaProcessingSettings,
  type PlannedRendition,
  type RenditionStatus,
} from "@veolms/contracts/media-processing";
import type { VideoQualityLevel } from "@veolms/contracts/media";
import {
  failureStatus,
  fenceHeld,
  LeaseLostError,
  releasedAttempts,
  retryDelaySeconds,
  shouldFailMedia,
  type JobFence,
} from "./fencing.ts";
import { SCRATCH_EXTRA_BYTES, SCRATCH_SOURCE_FACTOR } from "./plan.ts";

/**
 * Every query the worker makes. Writes to a claimed job are fenced on
 * `id + worker_id + attempts` (plus the claim time for video jobs, and an active
 * status): when the fence does
 * not match, another attempt owns the job and LeaseLostError is thrown.
 */

export type Db = Kysely<Database>;
export type VideoJobRow = Selectable<VideoJobTable>;
export type ImageJobRow = Selectable<ImageJobTable>;

/** How long a claim or renewal holds a job. */
export const LEASE_SECONDS = 120;

const ACTIVE_STATUSES = ["provisioning", "processing", "ready"] as const;

// --- Workers ------------------------------------------------------------------

export interface WorkerRow {
  id: string;
  name: string;
  version: string;
  ffmpegVersion: string | null;
  encoders: string[];
  hwaccel: string[];
  tags: string[];
  concurrency: number;
}

/** Inserts or refreshes the worker's row (also recreates it if removed). */
export async function upsertWorker(
  db: Db,
  worker: WorkerRow,
  runningJobs: number,
): Promise<void> {
  await sql`
    insert into media_workers
      (id, name, version, ffmpeg_version, encoders, hwaccel, tags,
       concurrency, running_jobs, started_at, last_seen_at)
    values (
      ${worker.id}, ${worker.name}, ${worker.version}, ${worker.ffmpegVersion},
      ${worker.encoders}::text[], ${worker.hwaccel}::text[], ${worker.tags}::text[],
      ${worker.concurrency}, ${runningJobs}, now(), now()
    )
    on conflict (id) do update set
      running_jobs = excluded.running_jobs,
      last_seen_at = now()
  `.execute(db);
}

/** Ids of workers that sent a heartbeat within the last `seconds`. */
export async function listLiveWorkerIds(
  db: Db,
  seconds: number,
): Promise<Set<string>> {
  const rows = await db
    .selectFrom("media_workers")
    .select("id")
    .where(
      "last_seen_at",
      ">",
      sql<Date>`now() - make_interval(secs => ${seconds})`,
    )
    .execute();
  return new Set(rows.map((row) => row.id));
}

export async function deleteWorker(db: Db, id: string): Promise<void> {
  await db.deleteFrom("media_workers").where("id", "=", id).execute();
}

// --- Settings -----------------------------------------------------------------

export async function loadProcessingSettings(
  db: Db,
): Promise<MediaProcessingSettings> {
  const row = await db
    .selectFrom("media_processing_settings")
    .select("settings")
    .limit(1)
    .executeTakeFirst();
  return resolveMediaProcessingSettings(row?.settings);
}

// --- Video jobs ---------------------------------------------------------------

/** Scratch space a video job needs (see `scratchReservationBytes`). */
const scratchBytesNeeded = sql`coalesce(video_size, 0) * ${sql.lit(SCRATCH_SOURCE_FACTOR)} + ${sql.lit(SCRATCH_EXTRA_BYTES)}`;

/** A queued job a worker with these tags may take now, disk space aside. */
function claimableVideoJob(tags: readonly string[]) {
  return sql`status = 'queued'
        and (lease_expires_at is null or lease_expires_at <= now())
        and profile_snapshot is not null
        and (required_tag is null or required_tag = any(${[...tags]}::text[]))`;
}

/**
 * Claims the oldest queued job this worker may take: one with a snapshot
 * (jobs without one belong to other dispatch strategies), whose required
 * tag the worker has, whose source fits the free scratch space, and whose
 * retry delay is over. A queued job's `lease_expires_at` is the time it
 * may be retried from (set by failJob); null means at once.
 */
export async function claimVideoJob(
  db: Db,
  input: {
    workerId: string;
    tags: readonly string[];
    freeBytes: number | null;
  },
): Promise<VideoJobRow | null> {
  const fitsDisk =
    input.freeBytes === null
      ? sql`true`
      : sql`${scratchBytesNeeded} <= ${input.freeBytes}`;
  const result = await sql<VideoJobRow>`
    with next as (
      select id from video_jobs
      where ${claimableVideoJob(input.tags)}
        and ${fitsDisk}
      order by created_at asc
      limit 1
      for update skip locked
    )
    update video_jobs as job set
      status = 'provisioning',
      worker_id = ${input.workerId},
      attempts = job.attempts + 1,
      lease_expires_at = now() + make_interval(secs => ${LEASE_SECONDS}),
      heartbeat_at = now(),
      -- Whole milliseconds, so the claim's fence can match it from a JS Date.
      started_at = date_trunc('milliseconds', now()),
      stage = 'probing',
      progress_percent = 0,
      error_code = null,
      error_message = null,
      completed_at = null,
      failed_at = null,
      updated_at = now()
    from next
    where job.id = next.id
    returning job.*
  `.execute(db);
  return result.rows[0] ?? null;
}

/**
 * The oldest queued jobs this worker would take but for its free scratch
 * space. They stay queued: a worker with more space may take them.
 */
export async function findVideoJobsSkippedForDisk(
  db: Db,
  input: {
    tags: readonly string[];
    freeBytes: number;
    /** The worker takes no video job at all below this. */
    minFreeBytes: number;
  },
): Promise<{ id: string; neededBytes: number }[]> {
  const needed = sql`greatest(${scratchBytesNeeded}, ${input.minFreeBytes}::bigint)`;
  const result = await sql<{ id: string; neededBytes: number }>`
    select id, ${needed} as "neededBytes" from video_jobs
    where ${claimableVideoJob(input.tags)}
      and ${needed} > ${input.freeBytes}::bigint
    order by created_at asc
    limit 5
  `.execute(db);
  return result.rows.map((row) => ({
    id: row.id,
    neededBytes: Number(row.neededBytes),
  }));
}

/** The `video_jobs` row is still the one this claim took (see `JobFence`). */
function ofClaim(fence: JobFence) {
  return fence.claimedAt
    ? sql<boolean>`started_at = ${fence.claimedAt}`
    : sql<boolean>`true`;
}

/** Applies a fenced update to the job; throws LeaseLostError when not ours. */
export async function updateJob(
  db: Db,
  fence: JobFence,
  values: {
    status?: "provisioning" | "processing" | "ready";
    stage?: MediaJobStage;
    progressPercent?: number;
    renewLease?: boolean;
  },
): Promise<void> {
  const result = await db
    .updateTable("video_jobs")
    .set({
      ...(values.status ? { status: values.status } : {}),
      ...(values.stage ? { stage: values.stage } : {}),
      ...(values.progressPercent !== undefined
        ? {
            progress_percent: sql<number>`greatest(progress_percent, ${Math.max(
              0,
              Math.min(100, Math.floor(values.progressPercent)),
            )})`,
          }
        : {}),
      ...(values.renewLease
        ? {
            lease_expires_at: sql<Date>`now() + make_interval(secs => ${LEASE_SECONDS})`,
            heartbeat_at: sql<Date>`now()`,
          }
        : {}),
      updated_at: new Date(),
    })
    .where("id", "=", fence.id)
    .where("worker_id", "=", fence.workerId)
    .where("attempts", "=", fence.attempts)
    .where(ofClaim(fence))
    .where("status", "in", [...ACTIVE_STATUSES])
    .executeTakeFirst();
  if (!fenceHeld(result.numUpdatedRows)) throw new LeaseLostError();
}

/**
 * Locks the job's row for this transaction, so writes beside it are fenced
 * too; throws LeaseLostError when the job is no longer ours.
 */
async function holdClaim(trx: Db, fence: JobFence): Promise<void> {
  const locked = await trx
    .selectFrom("video_jobs")
    .select(["id"])
    .where("id", "=", fence.id)
    .where("worker_id", "=", fence.workerId)
    .where("attempts", "=", fence.attempts)
    .where(ofClaim(fence))
    .where("status", "in", [...ACTIVE_STATUSES])
    .forUpdate()
    .executeTakeFirst();
  if (!locked) throw new LeaseLostError();
}

/** Writes the planned renditions (pending / not_applicable) for the job. */
export async function upsertRenditions(
  db: Db,
  fence: JobFence,
  renditions: readonly PlannedRendition[],
): Promise<void> {
  await db.transaction().execute(async (trx) => {
    await holdClaim(trx, fence);
    for (const rendition of renditions) {
      await sql`
      insert into video_renditions
        (id, job_id, quality, status, playlist_path, bitrate_kbps, width, height,
         error_code, completed_at, created_at, updated_at)
      values (
        ${crypto.randomUUID()}::uuid, ${fence.id}::uuid, ${rendition.quality},
        ${rendition.status}, null, ${rendition.videoBitrateKbps},
        ${rendition.width}, ${rendition.height}, null, null, now(), now()
      )
      on conflict (job_id, quality) do update set
        status = excluded.status,
        playlist_path = null,
        bitrate_kbps = excluded.bitrate_kbps,
        width = excluded.width,
        height = excluded.height,
        error_code = null,
        completed_at = null,
        updated_at = now()
    `.execute(trx);
    }
  });
}

export async function setRenditionStatus(
  db: Db,
  fence: JobFence,
  qualities: readonly VideoQualityLevel[],
  status: RenditionStatus,
  extra: {
    playlistPaths?: Partial<Record<VideoQualityLevel, string>>;
    errorCode?: MediaJobErrorCode;
  } = {},
): Promise<void> {
  await db.transaction().execute(async (trx) => {
    await holdClaim(trx, fence);
    for (const quality of qualities) {
      await trx
        .updateTable("video_renditions")
        .set({
          status,
          ...(extra.playlistPaths?.[quality]
            ? { playlist_path: extra.playlistPaths[quality] }
            : {}),
          ...(status === "ready" ? { completed_at: new Date() } : {}),
          ...(extra.errorCode ? { error_code: extra.errorCode } : {}),
          updated_at: new Date(),
        })
        .where("job_id", "=", fence.id)
        .where("quality", "=", quality)
        .execute();
    }
  });
}

/** Marks every rendition of the job not yet ready as failed. */
export async function failOpenRenditions(
  db: Db,
  jobId: string,
  code: MediaJobErrorCode,
): Promise<void> {
  await db
    .updateTable("video_renditions")
    .set({ status: "failed", error_code: code, updated_at: new Date() })
    .where("job_id", "=", jobId)
    .where("status", "in", ["pending", "processing"])
    .execute();
}

/**
 * Publishes a verified master: inserts a `video_outputs` row and marks the
 * (video) media ready, as the MediaConvert completion path does. `final`
 * completes the job; otherwise the job stays `processing` while the
 * remaining renditions encode.
 */
export async function publishOutput(
  db: Db,
  fence: JobFence,
  input: {
    videoId: string;
    manifestPath: string;
    final: boolean;
    /** Audio media keeps its status (lessons play the original file). */
    kind: "video" | "audio";
    durationSeconds: number | null;
    width: number | null;
    height: number | null;
    /** Chosen by the caller when a file has to name the output first. */
    outputId?: string;
  },
): Promise<string> {
  return await db.transaction().execute(async (trx) => {
    await holdClaim(trx, fence);

    // Always a new row: playback reads the newest output of the video.
    const outputId = input.outputId ?? crypto.randomUUID();
    await trx
      .insertInto("video_outputs")
      .values({
        id: outputId,
        video_id: input.videoId,
        master_playlist_path: input.manifestPath,
        created_at: new Date(),
      })
      .execute();

    await trx
      .updateTable("video_jobs")
      .set({
        // While higher rungs still encode the job stays `processing` (the
        // API's lease sweeper reclaims only provisioning/processing jobs).
        status: input.final ? "completed" : "processing",
        ...(input.final
          ? {
              progress_percent: 100,
              stage: "completed",
              completed_at: new Date(),
              lease_expires_at: null,
            }
          : {}),
        error_message: null,
        error_code: null,
        updated_at: new Date(),
      })
      .where("id", "=", fence.id)
      .execute();

    await trx
      .updateTable("media_assets")
      .set({
        ...(input.kind === "video" ? { status: "ready" as const } : {}),
        ...(input.durationSeconds
          ? { duration_seconds: Math.round(input.durationSeconds) }
          : {}),
        ...(input.width
          ? { width: sql<number>`coalesce(width, ${input.width})` }
          : {}),
        ...(input.height
          ? { height: sql<number>`coalesce(height, ${input.height})` }
          : {}),
        updated_at: new Date(),
      })
      .where("id", "=", input.videoId)
      .execute();
    return outputId;
  });
}

/**
 * Records a failed attempt (fenced): back to `queued` while attempts remain,
 * else `failed` with the media failed unless it is already playable. Open
 * qualities go back to `pending` for the retry, or are marked failed.
 * Returns the outcome, or null when the lease was already lost.
 */
export async function failJob(
  db: Db,
  fence: JobFence,
  input: { code: MediaJobErrorCode; message: string },
): Promise<"queued" | "failed" | null> {
  return await db.transaction().execute(async (trx) => {
    const job = await trx
      .selectFrom("video_jobs")
      .select(["id", "video_id", "kind", "attempts", "max_attempts"])
      .where("id", "=", fence.id)
      .where("worker_id", "=", fence.workerId)
      .where("attempts", "=", fence.attempts)
      .where(ofClaim(fence))
      .where("status", "in", [...ACTIVE_STATUSES])
      .forUpdate()
      .executeTakeFirst();
    if (!job) return null;
    const outcome = failureStatus({
      code: input.code,
      attempts: job.attempts,
      maxAttempts: job.max_attempts,
    });
    await trx
      .updateTable("video_jobs")
      .set({
        status: outcome,
        worker_id: null,
        // A queued retry waits out its delay (see claimVideoJob).
        lease_expires_at:
          outcome === "queued"
            ? sql<Date>`now() + make_interval(secs => ${retryDelaySeconds(job.attempts)})`
            : null,
        stage: outcome === "queued" ? "queued" : null,
        error_code: input.code,
        error_message: input.message.slice(0, 2000),
        ...(outcome === "failed" ? { failed_at: new Date() } : {}),
        updated_at: new Date(),
      })
      .where("id", "=", fence.id)
      .execute();
    // The next attempt encodes the open qualities again; only a job that
    // failed for good marks them failed.
    if (outcome === "queued") await resetOpenRenditions(trx, fence.id);
    else await failOpenRenditions(trx, fence.id, input.code);
    // Audio media never changes status: its lesson plays the original.
    if (outcome === "failed" && job.kind === "video") {
      const media = await trx
        .selectFrom("media_assets")
        .select("status")
        .where("id", "=", job.video_id)
        .forUpdate()
        .executeTakeFirst();
      if (shouldFailMedia(outcome, media?.status)) {
        await trx
          .updateTable("media_assets")
          .set({ status: "failed", updated_at: new Date() })
          .where("id", "=", job.video_id)
          .execute();
      }
    }
    return outcome;
  });
}

/**
 * Qualities an attempt left encoding go back to `pending` when its job
 * returns to the queue, as the API's lease sweeper does: nothing is
 * encoding them until a worker claims the job again.
 */
async function resetOpenRenditions(db: Db, jobId: string): Promise<void> {
  await db
    .updateTable("video_renditions")
    .set({ status: "pending", error_code: null, updated_at: new Date() })
    .where("job_id", "=", jobId)
    .where("status", "=", "processing")
    .execute();
}

/** Gives a job back on shutdown; the attempt does not count. */
export async function releaseJob(db: Db, fence: JobFence): Promise<boolean> {
  return await db.transaction().execute(async (trx) => {
    const released = await releaseJobRow(trx, fence);
    if (released) await resetOpenRenditions(trx, fence.id);
    return released;
  });
}

async function releaseJobRow(db: Db, fence: JobFence): Promise<boolean> {
  const result = await db
    .updateTable("video_jobs")
    .set({
      status: "queued",
      worker_id: null,
      attempts: releasedAttempts(fence.attempts),
      lease_expires_at: null,
      heartbeat_at: null,
      stage: "queued",
      updated_at: new Date(),
    })
    .where("id", "=", fence.id)
    .where("worker_id", "=", fence.workerId)
    .where("attempts", "=", fence.attempts)
    .where(ofClaim(fence))
    // A first_ready job already playable is released too: the next attempt
    // writes a new folder and output, and the media stays ready meanwhile.
    .where("status", "in", [...ACTIVE_STATUSES])
    .executeTakeFirst();
  return fenceHeld(result.numUpdatedRows);
}

export async function findMediaForJob(
  db: Db,
  mediaId: string,
): Promise<{ id: string; status: string; storage_key: string } | undefined> {
  return await db
    .selectFrom("media_assets")
    .select(["id", "status", "storage_key"])
    .where("id", "=", mediaId)
    .executeTakeFirst();
}

// --- Image jobs ---------------------------------------------------------------

export async function claimImageJob(
  db: Db,
  workerId: string,
): Promise<ImageJobRow | null> {
  const result = await sql<ImageJobRow>`
    with next as (
      select id from image_jobs
      where status = 'queued'
        and (lease_expires_at is null or lease_expires_at <= now())
      order by created_at asc
      limit 1
      for update skip locked
    )
    update image_jobs as job set
      status = 'processing',
      worker_id = ${workerId},
      attempts = job.attempts + 1,
      lease_expires_at = now() + make_interval(secs => ${LEASE_SECONDS}),
      started_at = now(),
      error_message = null,
      updated_at = now()
    from next
    where job.id = next.id
    returning job.*
  `.execute(db);
  return result.rows[0] ?? null;
}

export async function findImageMedia(db: Db, mediaId: string) {
  return await db
    .selectFrom("media_assets")
    .select([
      "id",
      "type",
      "status",
      "storage_key",
      "original_filename",
      "mime_type",
      "size_bytes",
      "metadata",
    ])
    .where("id", "=", mediaId)
    .executeTakeFirst();
}

/** Records the variants; the image keeps its status (it is ready already). */
export async function completeImageJob(
  db: Db,
  fence: JobFence,
  input: { mediaId: string; metadata: Json; width: number; height: number },
): Promise<void> {
  await db.transaction().execute(async (trx) => {
    const result = await trx
      .updateTable("image_jobs")
      .set({
        status: "completed",
        completed_at: new Date(),
        lease_expires_at: null,
        updated_at: new Date(),
      })
      .where("id", "=", fence.id)
      .where("worker_id", "=", fence.workerId)
      .where("attempts", "=", fence.attempts)
      .where("status", "=", "processing")
      .executeTakeFirst();
    if (!fenceHeld(result.numUpdatedRows)) throw new LeaseLostError();
    await trx
      .updateTable("media_assets")
      .set({
        metadata: input.metadata,
        width: sql<number>`coalesce(width, ${input.width})`,
        height: sql<number>`coalesce(height, ${input.height})`,
        updated_at: new Date(),
      })
      .where("id", "=", input.mediaId)
      .execute();
  });
}

export async function failImageJob(
  db: Db,
  fence: JobFence,
  input: { message: string; permanent: boolean },
): Promise<"queued" | "failed" | null> {
  const job = await db
    .selectFrom("image_jobs")
    .select(["attempts", "max_attempts"])
    .where("id", "=", fence.id)
    .executeTakeFirst();
  if (!job) return null;
  const outcome =
    !input.permanent && job.attempts < job.max_attempts ? "queued" : "failed";
  const result = await db
    .updateTable("image_jobs")
    .set({
      status: outcome,
      worker_id: null,
      // A queued retry waits out its delay (see claimImageJob).
      lease_expires_at:
        outcome === "queued"
          ? sql<Date>`now() + make_interval(secs => ${retryDelaySeconds(job.attempts)})`
          : null,
      error_message: input.message.slice(0, 2000),
      updated_at: new Date(),
    })
    .where("id", "=", fence.id)
    .where("worker_id", "=", fence.workerId)
    .where("attempts", "=", fence.attempts)
    .where("status", "=", "processing")
    .executeTakeFirst();
  return fenceHeld(result.numUpdatedRows) ? outcome : null;
}

export async function releaseImageJob(
  db: Db,
  fence: JobFence,
): Promise<boolean> {
  const result = await db
    .updateTable("image_jobs")
    .set({
      status: "queued",
      worker_id: null,
      attempts: releasedAttempts(fence.attempts),
      lease_expires_at: null,
      updated_at: new Date(),
    })
    .where("id", "=", fence.id)
    .where("worker_id", "=", fence.workerId)
    .where("attempts", "=", fence.attempts)
    .where("status", "=", "processing")
    .executeTakeFirst();
  return fenceHeld(result.numUpdatedRows);
}

export async function renewImageLease(
  db: Db,
  fence: JobFence,
): Promise<boolean> {
  const result = await db
    .updateTable("image_jobs")
    .set({
      lease_expires_at: sql<Date>`now() + make_interval(secs => ${LEASE_SECONDS})`,
      updated_at: new Date(),
    })
    .where("id", "=", fence.id)
    .where("worker_id", "=", fence.workerId)
    .where("attempts", "=", fence.attempts)
    .where("status", "=", "processing")
    .executeTakeFirst();
  return fenceHeld(result.numUpdatedRows);
}

// --- Chapter thumbnail jobs ---------------------------------------------------

export type ChapterThumbnailJobRow = Selectable<ChapterThumbnailJobTable>;

/** Scratch space a chapter-frame job needs: its source, plus the extra. */
const chapterScratchBytesNeeded = sql`coalesce(source_size, 0) + ${sql.lit(SCRATCH_EXTRA_BYTES)}`;

/**
 * Claims the oldest queued chapter-frame job whose source fits the free
 * scratch space and whose retry delay is over (`lease_expires_at` of a
 * queued job, as for video jobs).
 */
export async function claimChapterThumbnailJob(
  db: Db,
  input: { workerId: string; freeBytes: number | null },
): Promise<ChapterThumbnailJobRow | null> {
  const fitsDisk =
    input.freeBytes === null
      ? sql`true`
      : sql`${chapterScratchBytesNeeded} <= ${input.freeBytes}`;
  const result = await sql<ChapterThumbnailJobRow>`
    with next as (
      select id from chapter_thumbnail_jobs
      where status = 'queued'
        and (lease_expires_at is null or lease_expires_at <= now())
        and cardinality(times) > 0
        and ${fitsDisk}
      order by created_at asc
      limit 1
      for update skip locked
    )
    update chapter_thumbnail_jobs as job set
      status = 'processing',
      worker_id = ${input.workerId},
      attempts = job.attempts + 1,
      lease_expires_at = now() + make_interval(secs => ${LEASE_SECONDS}),
      started_at = date_trunc('milliseconds', now()),
      error_message = null,
      completed_at = null,
      updated_at = now()
    from next
    where job.id = next.id
    returning job.*
  `.execute(db);
  return result.rows[0] ?? null;
}

/** The chapter-frame job row is still the one this claim took. */
function chapterJobOfClaim(fence: JobFence) {
  return sql<boolean>`id = ${fence.id}::uuid
    and worker_id = ${fence.workerId}
    and attempts = ${fence.attempts}
    and status = 'processing'
    and ${fence.claimedAt ? sql`started_at = ${fence.claimedAt}` : sql`true`}`;
}

/** Renews the lease; false when the job is no longer this claim's. */
export async function renewChapterThumbnailLease(
  db: Db,
  fence: JobFence,
): Promise<boolean> {
  const result = await sql`
    update chapter_thumbnail_jobs set
      lease_expires_at = now() + make_interval(secs => ${LEASE_SECONDS}),
      updated_at = now()
    where ${chapterJobOfClaim(fence)}
  `.execute(db);
  return fenceHeld(result.numAffectedRows);
}

/**
 * Hands the written seconds to the API (`captured_times`, which it records
 * on the chapters) and takes them off `times`. Done, unless a request came
 * in while the job ran (`revision` moved on) and seconds are still open:
 * then it goes back to the queue, with fresh attempts, for those.
 * Returns the outcome, or null when the job is no longer this claim's.
 */
export async function completeChapterThumbnailJob(
  db: Db,
  fence: JobFence,
  input: { revision: number; captured: readonly number[] },
): Promise<"completed" | "queued" | null> {
  const captured = sql`${[...input.captured]}::integer[]`;
  const left = sql`array(select t from unnest(times) as t where t <> all(${captured}) order by t)`;
  const result = await sql<{ status: "completed" | "queued" }>`
    update chapter_thumbnail_jobs set
      captured_times = array(
        select distinct t from unnest(captured_times || ${captured}) as t order by t
      ),
      times = ${left},
      status = case
        when revision <> ${input.revision} and cardinality(${left}) > 0
          then 'queued' else 'completed'
      end,
      attempts = case
        when revision <> ${input.revision} and cardinality(${left}) > 0
          then 0 else attempts
      end,
      worker_id = null,
      lease_expires_at = null,
      completed_at = case
        when revision <> ${input.revision} and cardinality(${left}) > 0
          then null else now()
      end,
      updated_at = now()
    where ${chapterJobOfClaim(fence)}
    returning status
  `.execute(db);
  return result.rows[0]?.status ?? null;
}

/**
 * Records a failed attempt (fenced): back to the queue after the retry
 * delay while attempts remain and retrying can help, else failed.
 * Seconds written before the failure are still handed to the API.
 */
export async function failChapterThumbnailJob(
  db: Db,
  fence: JobFence,
  input: { message: string; permanent: boolean; captured: readonly number[] },
): Promise<"queued" | "failed" | null> {
  const captured = sql`${[...input.captured]}::integer[]`;
  const retry = sql`(not ${input.permanent}::boolean and attempts < max_attempts)`;
  const result = await sql<{ status: "queued" | "failed" }>`
    update chapter_thumbnail_jobs set
      captured_times = array(
        select distinct t from unnest(captured_times || ${captured}) as t order by t
      ),
      times = array(select t from unnest(times) as t where t <> all(${captured}) order by t),
      status = case when ${retry} then 'queued' else 'failed' end,
      worker_id = null,
      lease_expires_at = case
        when ${retry}
          then now() + make_interval(secs => ${retryDelaySeconds(fence.attempts)})
      end,
      error_message = ${input.message.slice(0, 2000)},
      updated_at = now()
    where ${chapterJobOfClaim(fence)}
    returning status
  `.execute(db);
  return result.rows[0]?.status ?? null;
}

/** Gives a job back on shutdown; the attempt does not count. */
export async function releaseChapterThumbnailJob(
  db: Db,
  fence: JobFence,
  captured: readonly number[],
): Promise<boolean> {
  const capturedSql = sql`${[...captured]}::integer[]`;
  const result = await sql`
    update chapter_thumbnail_jobs set
      captured_times = array(
        select distinct t from unnest(captured_times || ${capturedSql}) as t order by t
      ),
      times = array(select t from unnest(times) as t where t <> all(${capturedSql}) order by t),
      status = 'queued',
      worker_id = null,
      attempts = ${releasedAttempts(fence.attempts)},
      lease_expires_at = null,
      updated_at = now()
    where ${chapterJobOfClaim(fence)}
  `.execute(db);
  return fenceHeld(result.numAffectedRows);
}

/** Whether the job's row is still there (it goes with its media). */
export async function chapterThumbnailJobExists(
  db: Db,
  jobId: string,
): Promise<boolean> {
  const row = await db
    .selectFrom("chapter_thumbnail_jobs")
    .select("id")
    .where("id", "=", jobId)
    .executeTakeFirst();
  return row !== undefined;
}
