import type { LearningProgressExecutor } from "./learning-progress.repository.ts";
import * as learningProgressRepository from "./learning-progress.repository.ts";

/**
 * Where a learner last was in one lesson's video, for other modules (the
 * lesson's playback bootstrap starts the video there, on any device). It
 * reads only this module's own table, so it can be used where the full
 * learning-progress service (which reads the curriculum) cannot.
 */
export function createLessonPositionReader({
  database,
}: {
  database: LearningProgressExecutor;
}) {
  return {
    /**
     * Null when nothing is saved for the lesson. `seconds` is null for a row
     * with progress and no position; `savedAt` is then the row's own time.
     */
    async findLessonPosition(
      userId: string,
      courseId: string,
      lessonId: string,
    ): Promise<{ seconds: number | null; savedAt: Date } | null> {
      const row = await learningProgressRepository.findLessonPosition(
        database,
        userId,
        courseId,
        lessonId,
      );
      return row
        ? {
            seconds: row.position_updated_at ? row.position_seconds : null,
            savedAt: new Date(row.position_updated_at ?? row.updated_at),
          }
        : null;
    },
  };
}

export type LessonPositionReader = ReturnType<
  typeof createLessonPositionReader
>;
