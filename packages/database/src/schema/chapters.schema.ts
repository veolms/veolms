import type { Generated } from "kysely";

export interface LessonChapterTable {
  id: string;
  lesson_id: string;
  title: string;
  start_seconds: number;
  /** Storage key of the extracted first frame; null until the fleet reports it. */
  thumbnail_key: string | null;
  created_at: Date;
  updated_at: Date;
}

export type ChapterThumbnailJobStatus =
  "queued" | "processing" | "completed" | "failed";

/**
 * Chapter frames for the built-in media worker: one row per video. See
 * migration 20261212120000-chapter-thumbnail-jobs and
 * `enqueueChapterThumbnailJob`.
 */
export interface ChapterThumbnailJobTable {
  id: string;
  media_id: string;
  /** The video's source file, which the frames are taken from. */
  source_key: string;
  /** Bytes of the source, for the worker's scratch-space check. */
  source_size: Generated<number | string>;
  /** Chapter starts (whole seconds) still to capture. */
  times: Generated<number[]>;
  /** Seconds written to storage that the API has not recorded yet. */
  captured_times: Generated<number[]>;
  /** Goes up with every request; a run that saw an older one goes again. */
  revision: Generated<number>;
  status: Generated<ChapterThumbnailJobStatus>;
  attempts: Generated<number>;
  max_attempts: Generated<number>;
  worker_id: string | null;
  lease_expires_at: Date | null;
  error_message: string | null;
  /** The claim time (whole milliseconds); part of the worker's fence. */
  started_at: Date | null;
  completed_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}
