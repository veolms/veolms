import type { Generated, JSONColumnType } from "kysely";
import type { Json } from "./json.schema.ts";
import type {
  MediaJobKind,
  RenditionStatus,
  TranscodingProfileBase,
  TranscodingProfileKind,
  VideoJobStatus,
  VideoQualityLevel,
  YoutubeImportStatus,
} from "@veolms/contracts";

export type MediaAssetStatus =
  "uploading" | "uploaded" | "processing" | "ready" | "failed";

export interface ImageVariantMetadata {
  width: number;
  height: number;
  key: string;
  sizeBytes: number;
}

export interface ImageMetadata {
  original: {
    width: number;
    height: number;
    key: string;
    filename: string;
    mimeType: string;
    sizeBytes: number;
  };
  full: ImageVariantMetadata;
  variants: ImageVariantMetadata[];
}

export interface MediaAssetTable {
  id: string;
  owner_id: string;
  type: string;
  storage_provider: string;
  storage_key: string;
  original_filename: string;
  mime_type: string;
  size_bytes: number | string;
  width: number | null;
  height: number | null;
  duration_seconds: number | null;
  metadata: Json;
  status: MediaAssetStatus;
  /** Multipart upload handle while a resumable upload is in flight. */
  upload_id: string | null;
  /** Exact part size chosen for the in-flight resumable upload. */
  upload_part_size: number | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface VideoJobTable {
  id: string;
  video_id: string;
  status: VideoJobStatus;
  video_key: string;
  output_prefix: string;
  video_size: number;
  qualities: VideoQualityLevel[];
  worker_id: string | null;
  progress_percent: Generated<number>;
  attempts: Generated<number>;
  max_attempts: Generated<number>;
  error_message: string | null;
  original_file_key: string | null;
  video_metadata: JSONColumnType<
    Record<string, unknown>,
    Record<string, unknown> | string,
    Record<string, unknown> | string
  > | null;
  /** Provider-assigned job id (e.g. MediaConvert's) — required to cancel. */
  provider_job_id: string | null;
  /** `video` or `audio` (audio lessons use the same queue). */
  kind: Generated<MediaJobKind>;
  /** The site profile when the job was queued (null for audio/legacy). */
  profile_id: string | null;
  /** What the job is encoded from: `mediaJobSnapshotSchema`. */
  profile_snapshot: JSONColumnType<
    Record<string, unknown>,
    Record<string, unknown> | string,
    Record<string, unknown> | string
  > | null;
  /** When the API ran the after-publish side effects (worker jobs only). */
  post_processed_at: Date | null;
  /** When the API removed the unplayed files a finished worker job left. */
  storage_cleaned_at: Date | null;
  /** The built-in worker's lease; expired leases are swept back to queued. */
  lease_expires_at: Date | null;
  heartbeat_at: Date | null;
  /** `MediaJobStage` while the built-in worker runs it. */
  stage: string | null;
  /** `MediaJobErrorCode` of the last failure. */
  error_code: string | null;
  /** Only a worker reporting this tag may claim the job. */
  required_tag: string | null;
  created_at: Generated<Date>;
  started_at: Date | null;
  completed_at: Date | null;
  failed_at: Date | null;
  updated_at: Generated<Date>;
}

export interface VideoRenditionTable {
  id: string;
  job_id: string;
  quality: VideoQualityLevel;
  status: Generated<RenditionStatus>;
  playlist_path: string | null;
  bitrate_kbps: number | null;
  width: number | null;
  height: number | null;
  error_code: string | null;
  completed_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface TranscodingProfileTable {
  id: string;
  name: string;
  kind: TranscodingProfileKind;
  base: TranscodingProfileBase;
  /** `transcodingLadderSchema`. */
  ladder: JSONColumnType<unknown[], unknown[] | string, unknown[] | string>;
  /** `transcodingEncoderSettingsSchema`. */
  encoder: JSONColumnType<
    Record<string, unknown>,
    Record<string, unknown> | string,
    Record<string, unknown> | string
  >;
  extra_args: Generated<string[]>;
  is_hidden: Generated<boolean>;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** Single row; `settings` follows `mediaProcessingSettingsSchema`. */
export interface MediaProcessingSettingsTable {
  id: Generated<boolean>;
  settings: unknown;
  updated_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** One running media worker; refreshed by its heartbeat. */
export interface MediaWorkerTable {
  id: string;
  name: string;
  version: string;
  ffmpeg_version: string | null;
  encoders: Generated<string[]>;
  hwaccel: Generated<string[]>;
  tags: Generated<string[]>;
  concurrency: Generated<number>;
  running_jobs: Generated<number>;
  started_at: Generated<Date>;
  last_seen_at: Generated<Date>;
}

export type ImageJobStatus = "queued" | "processing" | "completed" | "failed";

export interface ImageJobTable {
  id: string;
  media_id: string;
  status: ImageJobStatus;
  attempts: number;
  error_message: string | null;
  worker_id: string | null;
  lease_expires_at: Date | null;
  max_attempts: Generated<number>;
  started_at: Date | null;
  completed_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export type YoutubeImportStage =
  "resolved" | "downloaded" | "packaged" | "uploaded";

export interface YoutubeImportJobTable {
  id: string;
  media_id: string;
  owner_id: string;
  course_id: string | null;
  lesson_id: string | null;
  /** The lesson's video when the import started; replaced only if unchanged. */
  replaces_media_id: string | null;
  source_url: string;
  youtube_id: string;
  status: YoutubeImportStatus;
  /** The last stage whose output is complete on disk/in storage. */
  completed_stage: YoutubeImportStage | null;
  stage_detail: string | null;
  progress_percent: Generated<number>;
  title: string | null;
  duration_seconds: number | null;
  qualities: JSONColumnType<string[], string[] | string, string[] | string>;
  attempts: Generated<number>;
  max_attempts: Generated<number>;
  error_message: string | null;
  cancel_requested: Generated<boolean>;
  lease_owner: string | null;
  lease_expires_at: Date | null;
  scratch_dir: string | null;
  created_at: Generated<Date>;
  started_at: Date | null;
  completed_at: Date | null;
  updated_at: Generated<Date>;
}

export type MediaSourceProvider = "youtube";

/** How a video's source was learned. */
export type MediaSourceRecordedVia = "import" | "cli" | "backfill";

/** Where a video came from, e.g. the YouTube video it was imported from. */
export interface MediaSourceTable {
  media_id: string;
  provider: MediaSourceProvider;
  /** The provider's id of the video (YouTube's 11-character id). */
  external_id: string;
  source_url: string;
  /** As the provider showed them at import time. */
  title: string | null;
  channel: string | null;
  recorded_via: MediaSourceRecordedVia;
  created_at: Generated<Date>;
}

export interface VideoOutputTable {
  id: string;
  video_id: string;
  master_playlist_path: string;
  created_at: Generated<Date>;
}
