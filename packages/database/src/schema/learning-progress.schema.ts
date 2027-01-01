import type { Generated } from "kysely";

/** Durable learner progress for one course lesson. */
export interface LearningProgressTable {
  id: string;
  user_id: string;
  course_id: string;
  lesson_id: string;
  progress_percent: number;
  /** Seconds into the lesson's video where the learner last was. */
  position_seconds: number | null;
  /** When `position_seconds` was saved: the last time it was played. */
  position_updated_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/**
 * What the server saw of a learner playing a lesson's video, from handing
 * out its address and tokens; nothing in it is reported by the page.
 */
export interface LessonPlaybackRecordTable {
  user_id: string;
  lesson_id: string;
  course_id: string;
  first_at: Generated<Date>;
  last_at: Generated<Date>;
  /** Times the video was asked for; 0 when carried over from progress. */
  opens: Generated<number>;
  /** Time a playback token was held by renewing it. */
  seconds: Generated<number>;
}
