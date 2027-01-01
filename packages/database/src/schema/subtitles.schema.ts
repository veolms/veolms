import type { Generated } from "kysely";

export interface LessonSubtitleTable {
  id: string;
  lesson_id: string;
  /** The video the cue timings were made for; only offered while it is the lesson's video. */
  media_asset_id: string;
  /** BCP 47 language tag, such as `en`. */
  language: string;
  label: string;
  kind: "captions" | "subtitles";
  /** WebVTT file inside the video's protected output folder. */
  storage_key: string;
  /** Where the file came from, such as `tagmango` or `youtube`. */
  source: string;
  created_at: Date;
  updated_at: Date;
  /** The file whose words the lesson search holds now; another one is read. */
  search_read_key: string | null;
  /** Not read again before this: being read, or its file was missing. */
  search_retry_at: Date | null;
}

/** About a minute of what a lesson's video says, for the lesson search. */
export interface LessonSegmentTable {
  id: Generated<string>;
  lesson_id: string;
  /** The video the times are of; searched only while it is the lesson's. */
  media_asset_id: string;
  /** The subtitle track it came from; null for text read off the picture. */
  subtitle_id: string | null;
  language: string;
  source: "speech" | "screen";
  start_seconds: number;
  end_seconds: number;
  body: string;
  /** A tsvector, as text. */
  words: string;
}
