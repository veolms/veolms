import type { LearningProgressExecutor } from "./learning-progress.repository.ts";
import * as learningProgressRepository from "./learning-progress.repository.ts";
import {
  readCourseWatchEvidence,
  type CourseWatchEvidence,
} from "./lesson-playback.repository.ts";

export type { CourseWatchEvidence };

export interface CourseCompletion {
  totalLessons: number;
  completedLessons: number;
  /** Share of the published lessons finished, 0–100, one decimal. */
  percent: number;
}

/**
 * A learner's share of a course's lessons finished, for other modules (the
 * course certificate). Reads only progress and the published lesson list,
 * so it can be used where the full learning-progress service cannot.
 */
export function createCourseCompletionReader({
  database,
}: {
  database: LearningProgressExecutor;
}) {
  return {
    async getCourseCompletion(
      userId: string,
      courseId: string,
    ): Promise<CourseCompletion> {
      const { totalLessons, completedLessons } =
        await learningProgressRepository.countCourseCompletion(
          database,
          userId,
          courseId,
        );
      const percent =
        totalLessons === 0
          ? 0
          : Math.floor((completedLessons / totalLessons) * 1000) / 10;
      return { totalLessons, completedLessons, percent };
    },

    /** What the server saw of the learner watching the course's videos. */
    async getWatchEvidence(
      userId: string,
      courseId: string,
    ): Promise<CourseWatchEvidence> {
      return await readCourseWatchEvidence(database, userId, courseId);
    },
  };
}

export type CourseCompletionReader = ReturnType<
  typeof createCourseCompletionReader
>;
