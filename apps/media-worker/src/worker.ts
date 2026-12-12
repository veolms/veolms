import { randomBytes } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import pg from "pg";
import { createDatabase } from "@veolms/database";
import { S3StorageService } from "@veolms/storage";
import {
  buildHwaccelTestArgs,
  ensureFfmpegBinary,
  getAvailableBytes,
  killAllActiveChildren,
  KNOWN_ENCODERS,
  QUICK_PROCESS_TIMEOUT_MS,
  resolveFfprobeBinary,
  runProcess,
} from "@veolms/media-tools";
import type { Hwaccel } from "@veolms/contracts/media-processing";
import type { WorkerConfig } from "./config.ts";
import type { JobContext } from "./context.ts";
import type { Logger } from "./logger.ts";
import {
  abandonedScratchDirs,
  chapterScratchReservationBytes,
  parseEncoders,
  parseFfmpegVersion,
  scratchReservationBytes,
  unreservedBytes,
  usableEncoders,
} from "./plan.ts";
import {
  claimChapterThumbnailJob,
  claimImageJob,
  claimVideoJob,
  deleteWorker,
  findVideoJobsSkippedForDisk,
  listLiveWorkerIds,
  upsertWorker,
  type WorkerRow,
} from "./repository.ts";
import { runChapterThumbnailJob } from "./chapter-thumbnail-job.ts";
import { runImageJob } from "./image-job.ts";
import { runVideoJob, type JobOutcome } from "./video-job.ts";

/** The channel the API's `worker` dispatch strategy notifies. */
export const MEDIA_JOBS_CHANNEL = "veolms_media_jobs";
const HEARTBEAT_MS = 10_000;
/** Below this much free scratch space no new video job is taken. */
const MIN_FREE_BYTES = 1024 ** 3;
/** How often queued jobs too big for the scratch space are warned about. */
const DISK_WARNING_INTERVAL_MS = 5 * 60 * 1000;
/**
 * A scratch folder of a worker with no heartbeat for this long (and not
 * modified for as long) belonged to a worker that died without cleaning up.
 */
const ABANDONED_SCRATCH_MS = 10 * 60 * 1000;

function readPackageVersion(): string {
  try {
    const file = new URL("../package.json", import.meta.url);
    const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as {
      version?: string;
    };
    return parsed.version ?? "0.0.0";
  } catch {
    return "0.0.0";
  }
}

/** A stable-looking id: the name, slugged, plus a random suffix. */
export function workerIdFor(
  name: string,
  suffix = randomBytes(4).toString("hex"),
) {
  const slug =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "worker";
  return `${slug}-${suffix}`;
}

interface Running {
  kind: "video" | "chapters" | "image";
  /** Scratch space held for the job until it ends. */
  reservedBytes: number;
  promise: Promise<JobOutcome>;
}

export interface MediaWorker {
  id: string;
  /** Stops claiming, drains, gives back what is left, removes the row. */
  stop(reason: string): Promise<void>;
}

export async function startMediaWorker(
  config: WorkerConfig,
  rootLogger: Logger,
): Promise<MediaWorker> {
  const ffmpegPath = await ensureFfmpegBinary(
    config.ffmpegPath,
    (level, message) => rootLogger[level](message),
  );
  if (!ffmpegPath) {
    throw new Error(
      "FFmpeg was not found and could not be downloaded. Install ffmpeg or set MEDIA_WORKER_FFMPEG_PATH.",
    );
  }
  const ffprobePath = await resolveFfprobeBinary(ffmpegPath);
  if (!ffprobePath) {
    throw new Error("ffprobe was not found next to ffmpeg or on PATH.");
  }
  const versionResult = await runProcess(ffmpegPath, ["-version"], {
    timeoutMs: QUICK_PROCESS_TIMEOUT_MS,
  });
  const encodersResult = await runProcess(
    ffmpegPath,
    ["-hide_banner", "-encoders"],
    { timeoutMs: QUICK_PROCESS_TIMEOUT_MS },
  );

  const id = workerIdFor(config.name);
  const logger = rootLogger.child({ workerId: id });
  // The hardware this worker really has: MEDIA_WORKER_HWACCEL, if a test
  // encode with it works. Otherwise every job would fail with ffmpeg_failed;
  // without it, profiles asking for hardware are encoded in software.
  const hwaccel = await verifyHwaccel(ffmpegPath, config.hwaccel, logger);
  const effectiveConfig: WorkerConfig = { ...config, hwaccel };
  const worker: WorkerRow = {
    id,
    name: config.name,
    version: readPackageVersion(),
    ffmpegVersion: parseFfmpegVersion(versionResult.stdout),
    encoders: usableEncoders(
      parseEncoders(encodersResult.stdout, KNOWN_ENCODERS),
      hwaccel,
    ),
    hwaccel: [hwaccel],
    tags: config.tags,
    concurrency: config.concurrency,
  };

  const db = createDatabase(config.databaseUrl, {
    applicationName: "veolms-media-worker",
    // Always the primary: a job's reads and writes must see each other.
    readUrl: "",
    max: config.concurrency * 2 + 3,
  });
  const storage = new S3StorageService({
    endpoint: config.storage.endpoint,
    requireVisibilityPrefix: true,
    region: config.storage.region,
    accessKeyId: config.storage.accessKeyId,
    secretAccessKey: config.storage.secretAccessKey,
    bucket: config.storage.bucket,
    forcePathStyle: config.storage.forcePathStyle,
  });

  const scratchRoot = path.join(config.tmpDir, "veolms-media-worker", id);
  await fsp.mkdir(scratchRoot, { recursive: true });

  const shutdown = new AbortController();
  const context: JobContext = {
    db,
    storage,
    config: effectiveConfig,
    logger,
    ffmpegPath,
    ffprobePath,
    workerId: id,
    scratchRoot,
    shutdown: shutdown.signal,
  };

  const running = new Map<string, Running>();
  let draining = false;
  let filling = false;
  let refillRequested = false;
  /** The latest `claimJobs` run; stop() waits for its claim to be tracked. */
  let claiming = Promise.resolve();

  await upsertWorker(db, worker, 0);
  await removeAbandonedScratch(db, path.dirname(scratchRoot), id, logger);
  logger.info("Media worker started", {
    name: config.name,
    ffmpeg: ffmpegPath,
    ffmpegVersion: worker.ffmpegVersion,
    encoders: worker.encoders,
    hwaccel,
    tags: config.tags,
    concurrency: config.concurrency,
    scratch: scratchRoot,
  });

  const heartbeat = setInterval(() => {
    upsertWorker(db, worker, running.size).catch((error: unknown) =>
      logger.warn("Worker heartbeat failed", { err: error }),
    );
  }, HEARTBEAT_MS);

  function track(
    key: string,
    kind: Running["kind"],
    promise: Promise<JobOutcome>,
    reservedBytes = 0,
  ) {
    const entry: Running = {
      kind,
      reservedBytes,
      promise: promise
        .catch((error: unknown) => {
          logger.error("Job handler crashed", { err: error, key });
          return "failed" as const;
        })
        .finally(() => {
          running.delete(key);
          upsertWorker(db, worker, running.size).catch(() => {});
          fill();
        }),
    };
    running.set(key, entry);
  }

  let nextDiskWarningAt = 0;
  /** Names the queued jobs that wait only because scratch space is short. */
  async function warnSkippedForDisk(freeBytes: number): Promise<void> {
    if (Date.now() < nextDiskWarningAt) return;
    const skipped = await findVideoJobsSkippedForDisk(db, {
      tags: config.tags,
      freeBytes,
      minFreeBytes: MIN_FREE_BYTES,
    });
    if (skipped.length === 0) return;
    nextDiskWarningAt = Date.now() + DISK_WARNING_INTERVAL_MS;
    for (const job of skipped) {
      logger.warn(
        "Not enough free scratch space for a queued job; it stays queued",
        { jobId: job.id, neededBytes: job.neededBytes, freeBytes },
      );
    }
  }

  /** Starts claiming, or has the claiming under way look once more. */
  function fill(): void {
    if (draining) return;
    if (filling) {
      refillRequested = true;
      return;
    }
    claiming = claimJobs();
  }

  /** Claims jobs until every slot is busy or the queue is empty. */
  async function claimJobs(): Promise<void> {
    filling = true;
    try {
      do {
        refillRequested = false;
        while (!draining && running.size < config.concurrency) {
          const freeBytes = await getAvailableBytes(scratchRoot);
          if (freeBytes !== null) await warnSkippedForDisk(freeBytes);
          // Read after the await: only jobs still running hold space.
          const availableBytes = unreservedBytes(
            freeBytes,
            [...running.values()].map((r) => r.reservedBytes),
          );
          if (availableBytes === null || availableBytes >= MIN_FREE_BYTES) {
            const job = await claimVideoJob(db, {
              workerId: id,
              tags: config.tags,
              freeBytes: availableBytes,
            });
            if (job) {
              logger.info("Claimed a media job", {
                jobId: job.id,
                mediaId: job.video_id,
                kind: job.kind,
                attempt: job.attempts,
              });
              // A retried job can be claimed again while its cancelled
              // run is still stopping, so the key is per claim.
              track(
                `video:${job.id}:${job.started_at?.getTime()}`,
                "video",
                runVideoJob(context, job),
                scratchReservationBytes(job.video_size),
              );
              continue;
            }
            if (draining) break;
            // Chapter frames read the whole source too.
            const chapters = await claimChapterThumbnailJob(db, {
              workerId: id,
              freeBytes: availableBytes,
            });
            if (chapters) {
              logger.info("Claimed a chapter frames job", {
                chapterJobId: chapters.id,
                mediaId: chapters.media_id,
                seconds: chapters.times,
                attempt: chapters.attempts,
              });
              track(
                `chapters:${chapters.id}:${chapters.started_at?.getTime()}`,
                "chapters",
                runChapterThumbnailJob(context, chapters),
                chapterScratchReservationBytes(chapters.source_size),
              );
              continue;
            }
          }
          if (draining) break;
          const image = await claimImageJob(db, id);
          if (image) {
            track(`image:${image.id}`, "image", runImageJob(context, image));
            continue;
          }
          break;
        }
      } while (refillRequested && !draining);
    } catch (error) {
      logger.warn("Claiming jobs failed", { err: error });
    } finally {
      filling = false;
    }
  }

  // LISTEN on a dedicated connection; reconnects after a drop.
  let listener: pg.Client | null = null;
  let listenRetry: NodeJS.Timeout | null = null;
  async function listen(): Promise<void> {
    if (draining) return;
    const client = new pg.Client({
      connectionString: config.databaseUrl,
      application_name: "veolms-media-worker-listen",
    });
    const retry = () => {
      if (listener === client) listener = null;
      client.end().catch(() => {});
      if (!draining && !listenRetry) {
        listenRetry = setTimeout(() => {
          listenRetry = null;
          void listen();
        }, 5_000);
      }
    };
    client.on("error", (error) => {
      logger.warn("LISTEN connection error; reconnecting", { err: error });
      retry();
    });
    client.on("notification", () => fill());
    try {
      await client.connect();
      await client.query(`LISTEN ${MEDIA_JOBS_CHANNEL}`);
      listener = client;
    } catch (error) {
      logger.warn("Could not LISTEN; relying on polling", { err: error });
      retry();
    }
  }
  await listen();

  const poll = setInterval(() => fill(), config.pollSeconds * 1000);
  fill();

  let stopping: Promise<void> | null = null;
  async function stop(reason: string): Promise<void> {
    stopping ??= (async () => {
      draining = true;
      clearInterval(poll);
      if (listenRetry) clearTimeout(listenRetry);
      await listener?.end().catch(() => {});
      // A claim already under way still takes its job: it must be tracked
      // here, to be drained or given back, before the pool closes.
      await claiming;
      logger.info("Stopping: no new jobs", {
        reason,
        running: running.size,
        drainSeconds: config.drainSeconds,
      });

      const all = () =>
        Promise.all([...running.values()].map((r) => r.promise));
      if (running.size > 0) {
        let timer: NodeJS.Timeout | undefined;
        await Promise.race([
          all(),
          new Promise((resolve) => {
            timer = setTimeout(resolve, config.drainSeconds * 1000);
          }),
        ]);
        clearTimeout(timer);
      }
      if (running.size > 0) {
        logger.info("Drain time over; giving running jobs back", {
          running: running.size,
        });
        shutdown.abort(new Error("The media worker is shutting down."));
        killAllActiveChildren();
        let timer: NodeJS.Timeout | undefined;
        await Promise.race([
          all(),
          new Promise((resolve) => {
            timer = setTimeout(resolve, 8_000);
          }),
        ]);
        clearTimeout(timer);
      }

      clearInterval(heartbeat);
      await fsp
        .rm(scratchRoot, { recursive: true, force: true })
        .catch(() => {});
      await deleteWorker(db, id).catch((error: unknown) =>
        logger.warn("Could not remove the worker row", { err: error }),
      );
      await db.destroy().catch(() => {});
      logger.info("Media worker stopped");
    })();
    return stopping;
  }

  return { id, stop };
}

/** `wanted` if a short test encode with it works, else `none`. */
async function verifyHwaccel(
  ffmpegPath: string,
  wanted: Hwaccel,
  logger: Logger,
): Promise<Hwaccel> {
  if (wanted === "none") return "none";
  const result = await runProcess(ffmpegPath, buildHwaccelTestArgs(wanted), {
    timeoutMs: QUICK_PROCESS_TIMEOUT_MS,
  }).catch((error: unknown) => ({
    code: -1,
    timedOut: false,
    stderr: error instanceof Error ? error.message : String(error),
  }));
  if (result.code === 0 && !result.timedOut) return wanted;
  logger.warn(
    `MEDIA_WORKER_HWACCEL=${wanted} does not work on this machine; encoding in software`,
    {
      hwaccel: wanted,
      timedOut: result.timedOut,
      error: result.stderr.trim().slice(-500),
    },
  );
  return "none";
}

/**
 * Deletes the scratch folders of workers that died without cleaning up
 * (a killed worker leaves its source copy and partial output behind; a
 * restarted one gets a new id, so nothing else ever removes them).
 */
async function removeAbandonedScratch(
  db: Parameters<typeof listLiveWorkerIds>[0],
  root: string,
  selfId: string,
  logger: Logger,
): Promise<void> {
  try {
    const liveIds = await listLiveWorkerIds(db, ABANDONED_SCRATCH_MS / 1000);
    const dirents = await fsp.readdir(root, { withFileTypes: true });
    const entries = await Promise.all(
      dirents
        .filter((entry) => entry.isDirectory())
        .map(async (entry) => ({
          name: entry.name,
          modifiedMs: (await fsp.stat(path.join(root, entry.name))).mtimeMs,
        })),
    );
    const abandoned = abandonedScratchDirs(entries, {
      selfId,
      liveIds,
      nowMs: Date.now(),
      minAgeMs: ABANDONED_SCRATCH_MS,
    });
    for (const name of abandoned) {
      await fsp.rm(path.join(root, name), { recursive: true, force: true });
    }
    if (abandoned.length > 0) {
      logger.info("Removed scratch folders of stopped workers", { abandoned });
    }
  } catch (error) {
    logger.warn("Could not clean up old scratch folders", { err: error });
  }
}
