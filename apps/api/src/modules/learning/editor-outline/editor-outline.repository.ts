import type { DatabaseExecutor } from "@veolms/database";

/** The statuses of a course its learners still have. */
const LEARNER_COURSE_STATUSES = ["published", "archived"] as const;

/** These courses as the tree names them, by title. */
export async function listCourseSummaries(
  database: DatabaseExecutor,
  courseIds: readonly string[],
) {
  if (courseIds.length === 0) return [];
  return await database
    .selectFrom("courses")
    .select(["id", "title", "slug"])
    .where("id", "in", courseIds)
    .where("status", "in", LEARNER_COURSE_STATUSES)
    .where("deleted_at", "is", null)
    .orderBy("title", "asc")
    .orderBy("id", "asc")
    .execute();
}
