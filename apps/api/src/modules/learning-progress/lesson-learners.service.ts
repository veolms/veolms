import type { DatabaseExecutor } from "@veolms/database";
import * as learningProgressRepository from "./learning-progress.repository.ts";

/** Learners who started the lesson: those with progress on it. */
export function countLearnersStarted(
  database: DatabaseExecutor,
  lessonId: string,
): Promise<number> {
  return learningProgressRepository.countLessonLearners(database, lessonId);
}
