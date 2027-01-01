import type { DatabaseExecutor } from "@veolms/database";
import * as repo from "../shared/coding.repository.ts";

/**
 * What uses a lab of the course, for its delete question: its placements
 * (which notes link to), the lessons whose lab list shows it, and the
 * learners with work on it, the work that stops it being deleted. `null`
 * when the course has no such lab, or it is deleted.
 */
export async function labUses(
  database: DatabaseExecutor,
  courseId: string,
  exerciseId: string,
): Promise<{
  assignmentIds: string[];
  lessons: number;
  learnersWithWork: number;
} | null> {
  const exercise = await repo.findExercise(database, exerciseId);
  if (!exercise || exercise.course_id !== courseId) return null;
  const links = await repo.listLinksByExercise(database, exerciseId);
  const assignmentIds = links.map((link) => link.id);
  const [lessons, learnersWithWork] = await Promise.all([
    repo.countExerciseLessons(database, exerciseId),
    repo.countLearnersWithWork(database, assignmentIds),
  ]);
  return { assignmentIds, lessons, learnersWithWork };
}

/** Labs, not deleted, in the lab list of any of these lessons. */
export function countLessonLabs(
  database: DatabaseExecutor,
  lessonIds: readonly string[],
): Promise<number> {
  return repo.countLessonExercises(database, lessonIds);
}
