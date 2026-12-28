import type { Kysely } from "kysely";
import type { Database } from "@veolms/database";
import * as mediaRepo from "./media.repository.ts";

export interface MediaStorageObject {
  mediaId: string;
  storageKey: string;
  /** "veo-media": storageKey is the Veo Media video id, deleted there. */
  deleteMode: "object" | "prefix" | "veo-media";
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
    const videoIds = media
      .filter((asset) => asset.type === "video")
      .map((asset) => asset.id);
    const outputs = await mediaRepo.findVideoOutputsByVideoIds(
      databaseExecutor,
      videoIds,
    );

    const objects: MediaStorageObject[] = [];
    for (const asset of media) {
      // Where a picture's resized copies, or a video's thumbnail, are kept.
      const root =
        asset.type === "image" && asset.storage_key.startsWith("protected/")
          ? "protected"
          : "public";
      const folder = `${root}/thumbnails/${asset.id}/`;
      // The whole folder only when it is this asset's alone: a picture must
      // be in it, and no kept asset may point into it.
      const isOwnFolder =
        (asset.type === "video" ||
          (asset.type === "image" && asset.storage_key.startsWith(folder))) &&
        !(await mediaRepo.hasOtherMediaUnder(
          databaseExecutor,
          folder,
          mediaIds,
        ));
      // shortcut: a size being resized while the folder is deleted can still
      // be saved after it; list the folder again later if that ever shows up.
      if (isOwnFolder) {
        objects.push({
          mediaId: asset.id,
          storageKey: folder,
          deleteMode: "prefix",
        });
      }
      // A picture's original goes with its folder.
      if (!(isOwnFolder && asset.type === "image")) {
        objects.push({
          mediaId: asset.id,
          storageKey: asset.storage_key,
          deleteMode: "object",
        });
      }
      if (asset.veo_media_video_id) {
        objects.push({
          mediaId: asset.id,
          storageKey: asset.veo_media_video_id,
          deleteMode: "veo-media",
        });
      }
    }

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
