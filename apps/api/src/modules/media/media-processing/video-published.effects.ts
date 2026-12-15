import type { FastifyBaseLogger } from "fastify";
import type { Kysely } from "kysely";
import type { Database } from "@veolms/database";
import type { AppServices } from "../../../services/index.ts";
import type { ChapterSyncService } from "../../courses/chapters/chapters.service.ts";
import * as mediaRepo from "../media.repository.ts";

/**
 * What happens after a video was published, whichever path published it
 * (the MediaConvert webhook, or the built-in worker which writes to the
 * database directly and is picked up by the sweeper).
 */
export async function runAfterVideoPublished({
  database,
  services,
  chapterSyncService,
  logger,
  mediaId,
  manifestKey,
  outputId,
  emitReady,
  chapterWarning,
}: {
  database: Kysely<Database>;
  services: AppServices;
  chapterSyncService: ChapterSyncService;
  logger?: FastifyBaseLogger | undefined;
  mediaId: string;
  manifestKey: string;
  outputId: string;
  /** Only the first publication of a video is announced. */
  emitReady: boolean;
  chapterWarning: string;
}): Promise<void> {
  if (emitReady)
    services.analyticsEvents?.emit("media.video.ready", {
      mediaId,
      manifestKey,
      outputId,
      at: new Date(),
    });

  // The duration is only reliable now, so chapters authored before the
  // upload finished are derived (and their frames requested) here.
  try {
    const readyMedia = await mediaRepo.findMediaAssetSummaryById(
      database,
      mediaId,
    );
    if (readyMedia) {
      await chapterSyncService.syncChaptersForMedia(
        {
          id: readyMedia.id,
          status: "ready",
          durationSeconds:
            readyMedia.duration_seconds === null ||
            readyMedia.duration_seconds === undefined
              ? null
              : Number(readyMedia.duration_seconds),
          storageKey: readyMedia.storage_key,
          masterPlaylistKey: manifestKey,
        },
        logger,
      );
    }
  } catch (err) {
    logger?.warn({ err, videoId: mediaId }, chapterWarning);
  }
}

/** The manifest key of a stored `master_playlist_path` (no `?v=` query). */
export function manifestKeyOf(storedPath: string): string {
  const key = storedPath.replace(/^\/+|\/+$/g, "");
  return key.split("?", 2)[0] ?? "";
}
