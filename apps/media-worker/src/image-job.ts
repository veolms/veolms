import fsp from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import type {
  ImageMetadata,
  ImageVariantMetadata,
  Json,
} from "@veolms/database";
import type { JobContext } from "./context.ts";
import {
  classifyError,
  JobError,
  LeaseLostError,
  type JobFence,
} from "./fencing.ts";
import { imageFullKey, imageVariantKey, variantWidthsFor } from "./keys.ts";
import {
  completeImageJob,
  failImageJob,
  findImageMedia,
  loadProcessingSettings,
  releaseImageJob,
  renewImageLease,
  type ImageJobRow,
} from "./repository.ts";
import type { JobOutcome } from "./video-job.ts";

/** The widest pre-made copy ("full"); larger originals are scaled down. */
const FULL_MAX_WIDTH = 4096;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Makes an image's WebP variants at the site's `images.variantWidths` (not
 * wider than the source) plus `full.webp`, and records them in
 * `media_assets.metadata` in the shape the API reads (`ImageMetadata`).
 * The image stays `ready`: it already was at upload.
 */
export async function runImageJob(
  context: JobContext,
  job: ImageJobRow,
): Promise<JobOutcome> {
  const fence: JobFence = {
    id: job.id,
    workerId: context.workerId,
    attempts: job.attempts,
  };
  const logger = context.logger.child({
    imageJobId: job.id,
    mediaId: job.media_id,
    attempt: job.attempts,
  });
  const workDir = path.join(
    context.scratchRoot,
    `image-${job.id}-a${job.attempts}`,
  );
  const heartbeat = setInterval(() => {
    renewImageLease(context.db, fence).catch((error: unknown) =>
      logger.warn("Image lease renewal failed", { err: error }),
    );
  }, 10_000);

  try {
    await fsp.mkdir(workDir, { recursive: true });
    const media = await findImageMedia(context.db, job.media_id);
    if (!media || media.type !== "image") {
      throw new JobError("source_missing", "The image no longer exists.");
    }
    const settings = await loadProcessingSettings(context.db);
    const sourcePath = path.join(workDir, "original");
    if (!(await context.storage.headObject(media.storage_key))) {
      throw new JobError("source_missing", "The image is not in storage.");
    }
    await context.storage.downloadObject(media.storage_key, sourcePath, {
      signal: context.shutdown,
    });

    const info = await sharp(sourcePath).metadata();
    if (info.format === "svg") {
      // A vector image needs no pre-made sizes.
      await completeImageJob(context.db, fence, {
        mediaId: media.id,
        metadata: (media.metadata ?? {}) as Json,
        width: info.width ?? 0,
        height: info.height ?? 0,
      });
      logger.info("Image is SVG; no variants made");
      return "completed";
    }
    // EXIF orientations 5-8 are rotated a quarter turn.
    const rotated = (info.orientation ?? 1) >= 5;
    const width = (rotated ? info.height : info.width) ?? 0;
    const height = (rotated ? info.width : info.height) ?? 0;
    if (width <= 0 || height <= 0) {
      throw new JobError("source_missing", "The image could not be read.");
    }

    const quality = settings.images.quality;
    const render = async (
      targetWidth: number,
      key: string,
    ): Promise<ImageVariantMetadata> => {
      const output = await sharp(sourcePath)
        .rotate()
        .resize({ width: targetWidth, withoutEnlargement: true })
        .webp({ quality })
        .toBuffer({ resolveWithObject: true });
      await context.storage.putObject(
        key,
        output.data,
        "image/webp",
        output.data.byteLength,
      );
      return {
        width: targetWidth,
        height: output.info.height,
        key,
        sizeBytes: output.data.byteLength,
      };
    };

    const variants: ImageVariantMetadata[] = [];
    for (const variantWidth of variantWidthsFor(
      settings.images.variantWidths,
      width,
    )) {
      variants.push(
        await render(
          variantWidth,
          imageVariantKey(media.storage_key, media.id, variantWidth),
        ),
      );
    }
    const full = await render(
      Math.min(width, FULL_MAX_WIDTH),
      imageFullKey(media.storage_key, media.id),
    );

    const metadata: ImageMetadata = {
      original: {
        width,
        height,
        key: media.storage_key,
        filename: media.original_filename,
        mimeType: media.mime_type,
        sizeBytes: Number(media.size_bytes),
      },
      full,
      variants,
    };
    await completeImageJob(context.db, fence, {
      mediaId: media.id,
      metadata: {
        ...(isRecord(media.metadata) ? media.metadata : {}),
        ...metadata,
      } as unknown as Json,
      width,
      height,
    });
    logger.info("Image variants ready", {
      widths: variants.map((variant) => variant.width),
    });
    return "completed";
  } catch (error) {
    if (error instanceof LeaseLostError) return "lease_lost";
    if (context.shutdown.aborted) {
      const released = await releaseImageJob(context.db, fence).catch(
        () => false,
      );
      return released ? "released" : "lease_lost";
    }
    const { code, message } = classifyError(error);
    logger.error("Image job failed", { code, error: message });
    const outcome = await failImageJob(context.db, fence, {
      message,
      permanent: code === "source_missing",
    }).catch((writeError: unknown) => {
      logger.error("Could not record the image failure", { err: writeError });
      return null;
    });
    if (outcome === null) return "lease_lost";
    return outcome === "queued" ? "requeued" : "failed";
  } finally {
    clearInterval(heartbeat);
    await fsp.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}
