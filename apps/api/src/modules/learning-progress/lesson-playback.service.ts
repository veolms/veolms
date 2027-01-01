import { withLocalCommit, type Database } from "@veolms/database";
import type { Kysely } from "kysely";

import * as lessonPlaybackRepository from "./lesson-playback.repository.ts";

/** Allowance for a token renewed as it runs out, and the request itself. */
const TOKEN_RENEWAL_SLACK_SECONDS = 30;

/**
 * Records that a learner was given a lesson's video, for the media module,
 * which hands videos out. It is the server's own note of what was opened
 * and for how long, beside the progress the page reports.
 */
export function createLessonPlaybackRecorder({
  database,
}: {
  database: Kysely<Database>;
}) {
  return {
    async record(input: {
      userId: string;
      lessonId: string;
      courseId: string;
      /** How long a playback token lasts. */
      tokenSeconds: number;
      /**
       * A new token for a video already handed out: only a player that loads
       * the video asks for one. A start answer is also asked for to get a
       * lesson ready, so the time before it is not counted as playing.
       */
      renewal: boolean;
    }): Promise<void> {
      // Written while a video starts: it does not wait for the standby.
      await withLocalCommit(database, (executor) =>
        lessonPlaybackRepository.upsertLessonPlayback(executor, {
          userId: input.userId,
          lessonId: input.lessonId,
          courseId: input.courseId,
          heldSeconds: input.renewal
            ? input.tokenSeconds + TOKEN_RENEWAL_SLACK_SECONDS
            : 0,
        }),
      );
    },
  };
}

export type LessonPlaybackRecorder = ReturnType<
  typeof createLessonPlaybackRecorder
>;
