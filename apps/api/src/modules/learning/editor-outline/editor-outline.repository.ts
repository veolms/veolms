import type { DatabaseExecutor } from "@veolms/database";
import { sql } from "kysely";

/** The statuses of a course its learners still have. */
const LEARNER_COURSE_STATUSES = ["published", "archived"] as const;

/**
 * These courses as the tree names them, by title, each with the learner's
 * progress counted as its outline counts it: published lessons of live
 * sections, done from `donePercent`.
 */
export async function listCourseSummaries(
  database: DatabaseExecutor,
  userId: string,
  courseIds: readonly string[],
  donePercent: number,
) {
  if (courseIds.length === 0) return [];
  return await database
    .selectFrom("courses")
    .leftJoin("course_sections as section", (join) =>
      join
        .onRef("section.course_id", "=", "courses.id")
        .on("section.deleted_at", "is", null),
    )
    .leftJoin("course_lessons as lesson", (join) =>
      join
        .onRef("lesson.section_id", "=", "section.id")
        .onRef("lesson.course_id", "=", "courses.id")
        .on("lesson.is_published", "=", true)
        .on("lesson.deleted_at", "is", null),
    )
    .leftJoin("learning_progress as lp", (join) =>
      join
        .onRef("lp.lesson_id", "=", "lesson.id")
        .onRef("lp.course_id", "=", "courses.id")
        .on("lp.user_id", "=", userId),
    )
    .select([
      "courses.id",
      "courses.title",
      "courses.slug",
      sql<number>`count(lesson.id)::int`.as("total"),
      sql<number>`(count(lesson.id) filter (where lp.progress_percent >= ${sql.lit(donePercent)}))::int`.as(
        "done",
      ),
    ])
    .where("courses.id", "in", courseIds)
    .where("courses.status", "in", LEARNER_COURSE_STATUSES)
    .where("courses.deleted_at", "is", null)
    .groupBy("courses.id")
    .orderBy("courses.title", "asc")
    .orderBy("courses.id", "asc")
    .execute();
}
