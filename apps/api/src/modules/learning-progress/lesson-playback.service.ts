import { withLocalCommit, type Database } from "@veolms/database";
import type { FastifyBaseLogger } from "fastify";
import type { Kysely } from "kysely";

import * as lessonPlaybackRepository from "./lesson-playback.repository.ts";

/** Allowance for a token renewed as it runs out, and the request itself. */
const TOKEN_RENEWAL_SLACK_SECONDS = 30;

/**
 * More different lessons in a day than this is written in the server's log:
 * it may be an account that is shared, or that copies a course. Nobody is
 * refused or told. Lessons only made ready (pointed at in the list) count.
 */
const MANY_LESSONS_A_DAY = 100;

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
  /** What was last written of an account: the day and how many hundreds. */
  const written = new Map<string, string>();
  return {
    async record(
      input: {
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
      },
      logger?: FastifyBaseLogger,
    ): Promise<void> {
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
      // A new token is for a lesson counted when it was opened.
      if (input.renewal) return;
      const lessons = await lessonPlaybackRepository.countLessonsOpened(
        database,
        input.userId,
      );
      if (lessons.day > MANY_LESSONS_A_DAY) {
        // Once a day for each hundred, not for every lesson after it.
        const day = new Date().toISOString().slice(0, 10);
        const line = `${day} ${Math.floor((lessons.day - 1) / MANY_LESSONS_A_DAY)}`;
        if (written.get(input.userId) === line) return;
        written.set(input.userId, line);
        logger?.warn(
          {
            userId: input.userId,
            lessonsInHour: lessons.hour,
            lessonsInDay: lessons.day,
          },
          "An account was given the videos of many different lessons in a day.",
        );
      }
    },
  };
}

export type LessonPlaybackRecorder = ReturnType<
  typeof createLessonPlaybackRecorder
>;
