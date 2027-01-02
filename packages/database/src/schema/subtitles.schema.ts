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
  /** The lesson search: the file it last looked at; another one is read at once. */
  search_checked_key: string | null;
  /** Size and ETag (or a hash) of the file whose words it holds: the same name may get new words. */
  search_read_version: string | null;
  /** The same file is looked at again from then on. */
  search_check_at: Date | null;
  /** Looks in a row that did not end in a read; each one waits longer. */
  search_failures: Generated<number>;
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
