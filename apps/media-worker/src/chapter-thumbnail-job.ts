import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { probeSource } from "@veolms/media-tools";
import {
  assertFfmpegSucceeded,
  runFfmpeg,
  type JobContext,
} from "./context.ts";
import {
  classifyError,
  JobError,
  LeaseLostError,
  PERMANENT_ERROR_CODES,
  type JobFence,
} from "./fencing.ts";
import {
  chapterFrameAt,
  CHAPTER_FRAME_MAX_WIDTH,
  frameCaptureArgs,
} from "./frames.ts";
import { chapterThumbnailKey, claimFolderName } from "./keys.ts";
import {
  chapterThumbnailJobExists,
  completeChapterThumbnailJob,
  failChapterThumbnailJob,
  releaseChapterThumbnailJob,
  renewChapterThumbnailLease,
  type ChapterThumbnailJobRow,
} from "./repository.ts";
import type { JobOutcome } from "./video-job.ts";

const HEARTBEAT_MS = 10_000;
const FRAME_TIMEOUT_MS = 2 * 60_000;

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) {
    throw signal.reason instanceof Error
      ? signal.reason
      : new Error("The job was stopped.");
  }
}

/**
 * Captures one frame per chapter start of a video, as the MediaConvert
 * capture does: `public/chapter-thumbnails/<media>/<second>.webp`, 480 wide
 * (square pixels). The seconds written go to `captured_times`; the API
 * sweeper records them on the lesson chapters. A frame the video has no
 * picture for is skipped and logged; the job fails only if none is made.
 */
export async function runChapterThumbnailJob(
  context: JobContext,
  job: ChapterThumbnailJobRow,
): Promise<JobOutcome> {
  const fence: JobFence = {
    id: job.id,
    workerId: context.workerId,
    attempts: job.attempts,
    claimedAt: job.started_at ?? undefined,
  };
  const logger = context.logger.child({
    chapterJobId: job.id,
    mediaId: job.media_id,
    attempt: job.attempts,
  });
  const workDir = path.join(
    context.scratchRoot,
    `chapters-${job.id}-${claimFolderName(job.attempts, job.started_at ?? undefined)}`,
  );
  const abort = new AbortController();
  const onShutdown = () => abort.abort(context.shutdown.reason);
  context.shutdown.addEventListener("abort", onShutdown, { once: true });
  let leaseLost = false;
  const heartbeat = setInterval(() => {
    renewChapterThumbnailLease(context.db, fence)
      .then((held) => {
        if (held) return;
        leaseLost = true;
        logger.warn("Lease lost; stopping the chapter frames");
        abort.abort(new LeaseLostError());
      })
      .catch((error: unknown) =>
        logger.warn("Chapter frame lease renewal failed", { err: error }),
      );
  }, HEARTBEAT_MS);

  /** Seconds whose frame is in storage. */
  const captured: number[] = [];
  /** Removes this run's frames when the video was deleted meanwhile. */
  const removeIfMediaGone = async () => {
    if (captured.length === 0) return;
    if (await chapterThumbnailJobExists(context.db, job.id)) return;
    await context.storage.deleteObjects(
      captured.map((second) => chapterThumbnailKey(job.media_id, second)),
    );
    logger.info("The video was deleted; removed the frames just written", {
      seconds: captured,
    });
  };

  try {
    await fsp.mkdir(workDir, { recursive: true });
    const signal = abort.signal;
    logger.info("Chapter frames started", { seconds: job.times });

    if (!(await context.storage.headObject(job.source_key))) {
      throw new JobError(
        "source_missing",
        `The video's file is not in storage (${job.source_key}).`,
      );
    }
    const extension = path.extname(job.source_key).replace(/[^.a-z0-9]/gi, "");
    const sourcePath = path.join(workDir, `source${extension || ".bin"}`);
    try {
      await context.storage.downloadObject(job.source_key, sourcePath, {
        signal,
      });
    } catch (error) {
      throwIfAborted(signal);
      throw error;
    }
    throwIfAborted(signal);
    const probe = await probeSource(context.ffprobePath, sourcePath, {
      signal,
    });
    throwIfAborted(signal);
    if (!probe.hasVideo) {
      throw new JobError("no_video_stream", "The file has no video stream.");
    }

    const skipped: number[] = [];
    for (const second of job.times) {
      const framePath = path.join(workDir, `${second}.png`);
      const result = await runFfmpeg(
        context,
        frameCaptureArgs({
          atSeconds: chapterFrameAt(second, probe.durationSeconds),
          inputPath: sourcePath,
          outputPath: framePath,
          maxWidth: CHAPTER_FRAME_MAX_WIDTH,
        }),
        { timeoutMs: FRAME_TIMEOUT_MS, signal },
      );
      throwIfAborted(signal);
      assertFfmpegSucceeded(result, `Capturing the frame at ${second} s`);
      // Past the last picture FFmpeg succeeds and writes nothing.
      if (!fs.existsSync(framePath)) {
        skipped.push(second);
        continue;
      }
      const webp = await sharp(framePath).webp({ quality: 80 }).toBuffer();
      throwIfAborted(signal);
      try {
        await context.storage.putObject(
          chapterThumbnailKey(job.media_id, second),
          webp,
          "image/webp",
          webp.byteLength,
        );
      } catch (error) {
        throw new JobError(
          "upload_failed",
          `Uploading the frame at ${second} s failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      captured.push(second);
    }
    if (skipped.length > 0) {
      logger.warn(
        "No picture at these chapter starts; their frames are skipped",
        {
          seconds: skipped,
          durationSeconds: probe.durationSeconds,
        },
      );
    }
    if (captured.length === 0) {
      throw new JobError(
        "ffmpeg_failed",
        `No chapter frame could be captured (seconds ${skipped.join(", ")}).`,
      );
    }

    const outcome = await completeChapterThumbnailJob(context.db, fence, {
      revision: job.revision,
      captured,
    });
    if (outcome === null) throw new LeaseLostError();
    logger.info(
      outcome === "queued"
        ? "Chapter frames written; new chapters came in meanwhile, queued again for them"
        : "Chapter frames written",
      { seconds: captured },
    );
    return outcome === "queued" ? "requeued" : "completed";
  } catch (error) {
    if (leaseLost || error instanceof LeaseLostError) {
      await removeIfMediaGone().catch((cleanupError: unknown) =>
        logger.warn("Could not remove the frames of a deleted video", {
          err: cleanupError,
        }),
      );
      logger.warn("Chapter frames abandoned: the job is no longer ours");
      return "lease_lost";
    }
    if (context.shutdown.aborted) {
      const released = await releaseChapterThumbnailJob(
        context.db,
        fence,
        captured,
      ).catch((releaseError: unknown) => {
        logger.error("Could not release the chapter frames job", {
          err: releaseError,
        });
        return false;
      });
      logger.info(
        released
          ? "Chapter frames job released to the queue"
          : "Chapter frames job was no longer ours",
      );
      return released ? "released" : "lease_lost";
    }
    const { code, message } = classifyError(error);
    logger.error("Chapter frames failed", { code, error: message });
    try {
      const outcome = await failChapterThumbnailJob(context.db, fence, {
        message,
        permanent: PERMANENT_ERROR_CODES.has(code),
        captured,
      });
      if (outcome === null) {
        await removeIfMediaGone().catch(() => {});
        return "lease_lost";
      }
      logger.info(
        outcome === "queued"
          ? "Chapter frames queued for retry"
          : "Chapter frames failed for good",
      );
      return outcome === "queued" ? "requeued" : "failed";
    } catch (writeError) {
      logger.error("Could not record the chapter frames failure", {
        err: writeError,
      });
      return "failed";
    }
  } finally {
    clearInterval(heartbeat);
    context.shutdown.removeEventListener("abort", onShutdown);
    await fsp.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}
