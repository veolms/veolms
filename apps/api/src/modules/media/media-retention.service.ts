import type { Kysely } from "kysely";
import type { Database } from "@veolms/database";
import { chapterThumbnailKeyPrefix } from "../courses/chapters/chapters.service.ts";
import * as mediaRepo from "./media.repository.ts";

export interface MediaStorageObject {
  mediaId: string;
  storageKey: string;
  deleteMode: "object" | "prefix";
}

/** Folders that hold many videos' files. */
const SHARED_FOLDERS: ReadonlySet<string> = new Set(
  ["", "public/", "protected/"].flatMap((root) => [
    root,
    `${root}transcoded/`,
    `${root}media/`,
    `${root}thumbnails/`,
  ]),
);

export interface MediaRetentionServiceOptions {
  database: Kysely<Database>;
}

/**
 * Media-owned persistence operations used by another domain's retention
 * workflow. The caller decides which assets are safe to purge; this service
 * owns locking, storage-key resolution, and media-row deletion.
 */
export function createMediaRetentionService({
  database,
}: MediaRetentionServiceOptions) {
  async function getMediaAssetsForDeletion(
    mediaIds: string[],
    databaseExecutor: Kysely<Database> = database,
  ) {
    return await mediaRepo.findMediaAssetsByIds(
      databaseExecutor,
      mediaIds,
      undefined,
      true,
    );
  }

  async function getStorageObjectsForMedia(
    mediaIds: string[],
    databaseExecutor: Kysely<Database> = database,
  ): Promise<MediaStorageObject[]> {
    const media = await mediaRepo.findMediaAssetsByIds(
      databaseExecutor,
      mediaIds,
    );
    // Audio assets get HLS outputs from the media worker too.
    const videoIds = media
      .filter((asset) => asset.type === "video" || asset.type === "audio")
      .map((asset) => asset.id);
    const outputs = await mediaRepo.findVideoOutputsByVideoIds(
      databaseExecutor,
      videoIds,
    );

    const objects: MediaStorageObject[] = media.map((asset) => ({
      mediaId: asset.id,
      storageKey: asset.storage_key,
      deleteMode: "object",
    }));

    for (const output of outputs) {
      const folder = output.master_playlist_path.slice(
        0,
        output.master_playlist_path.lastIndexOf("/") + 1,
      );
      // A folder every video shares ("protected/", "protected/transcoded/")
      // is never one video's: only the manifest itself goes.
      const isOwnFolder = !SHARED_FOLDERS.has(folder);
      objects.push({
        mediaId: output.video_id,
        storageKey: isOwnFolder ? folder : output.master_playlist_path,
        deleteMode: isOwnFolder ? "prefix" : "object",
      });
    }

    // Chapter frames (the MediaConvert capture or the built-in worker's).
    for (const asset of media) {
      if (asset.type !== "video") continue;
      objects.push({
        mediaId: asset.id,
        storageKey: chapterThumbnailKeyPrefix(asset.id),
        deleteMode: "prefix",
      });
    }

    // A built-in worker job has a folder of its own, which may hold files of
    // a run that never published. Its row goes with the media, so the
    // sweeper could not find them later.
    const jobs = await mediaRepo.findVideoJobFoldersByVideoIds(
      databaseExecutor,
      videoIds,
    );
    for (const job of jobs) {
      const folder = job.output_prefix?.replace(/\/+$/u, "");
      if (!folder?.endsWith(`/j-${job.id}`)) continue;
      objects.push({
        mediaId: job.video_id,
        storageKey: `${folder}/`,
        deleteMode: "prefix",
      });
    }

    return objects;
  }

  async function deleteMediaAssets(
    mediaIds: string[],
    databaseExecutor: Kysely<Database> = database,
  ) {
    await mediaRepo.deleteMediaAssets(databaseExecutor, mediaIds);
  }

  return {
    getMediaAssetsForDeletion,
    getStorageObjectsForMedia,
    deleteMediaAssets,
  };
}

export type MediaRetentionService = ReturnType<
  typeof createMediaRetentionService
>;
