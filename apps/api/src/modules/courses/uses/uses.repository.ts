import type { DatabaseExecutor } from "@veolms/database";
import { sql } from "kysely";

/** A section of the course that is not deleted. */
export function findLiveSection(
  database: DatabaseExecutor,
  courseId: string,
  sectionId: string,
) {
  return database
    .selectFrom("course_sections")
    .select("id")
    .where("id", "=", sectionId)
    .where("course_id", "=", courseId)
    .where("deleted_at", "is", null)
    .executeTakeFirst();
}

/** A lesson of the course that is not deleted. */
export function findLiveLesson(
  database: DatabaseExecutor,
  courseId: string,
  lessonId: string,
) {
  return database
    .selectFrom("course_lessons")
    .select("id")
    .where("id", "=", lessonId)
    .where("course_id", "=", courseId)
    .where("deleted_at", "is", null)
    .executeTakeFirst();
}

/** The section's lessons that are not deleted. */
export async function listLiveLessonIds(
  database: DatabaseExecutor,
  sectionId: string,
): Promise<string[]> {
  const rows = await database
    .selectFrom("course_lessons")
    .select("id")
    .where("section_id", "=", sectionId)
    .where("deleted_at", "is", null)
    .execute();
  return rows.map((row) => row.id);
}

/** Files, not removed, attached to any of these lessons. */
export async function countLiveResources(
  database: DatabaseExecutor,
  lessonIds: readonly string[],
): Promise<number> {
  if (lessonIds.length === 0) return 0;
  const row = await database
    .selectFrom("lesson_resources")
    .select(sql<number>`count(*)::int`.as("count"))
    .where("lesson_id", "in", [...lessonIds])
    .where("deleted_at", "is", null)
    .executeTakeFirst();
  return row?.count ?? 0;
}

/** Notes, not deleted, of any of these lessons. */
export async function countLiveNotes(
  database: DatabaseExecutor,
  lessonIds: readonly string[],
): Promise<number> {
  if (lessonIds.length === 0) return 0;
  const row = await database
    .selectFrom("course_lesson_notes")
    .select(sql<number>`count(*)::int`.as("count"))
    .where("lesson_id", "in", [...lessonIds])
    .where("deleted_at", "is", null)
    .executeTakeFirst();
  return row?.count ?? 0;
}

/**
 * Notes that show the quiz, in their draft or in the copy learners read, in
 * any course: deleting the quiz takes it out of all of them. Notes of a
 * deleted lesson or course are left out.
 */
export async function countNotesShowingQuiz(
  database: DatabaseExecutor,
  quizId: string,
): Promise<number> {
  const vars = sql`jsonb_build_object('id', ${quizId}::text)`;
  const path = sql`'lax $.** ? (@.type == "quiz" && @.quizId == $id)'`;
  const row = await database
    .selectFrom("course_lesson_notes as n")
    .innerJoin("course_lessons as l", "l.id", "n.lesson_id")
    .innerJoin("courses as c", "c.id", "l.course_id")
    .select(sql<number>`count(*)::int`.as("count"))
    .where("n.deleted_at", "is", null)
    .where("l.deleted_at", "is", null)
    .where("c.deleted_at", "is", null)
    .where(
      sql<boolean>`(jsonb_path_exists(n.doc, ${path}, ${vars}) or coalesce(jsonb_path_exists(n.published_doc, ${path}, ${vars}), false))`,
    )
    .executeTakeFirst();
  return row?.count ?? 0;
}

/**
 * Notes that show any of these lab placements, in their draft or in the
 * copy learners read. Notes of a deleted lesson or course are left out.
 */
export async function countNotesShowingLabs(
  database: DatabaseExecutor,
  assignmentIds: readonly string[],
): Promise<number> {
  if (assignmentIds.length === 0) return 0;
  const path = sql`'lax $.** ? (@.type == "lab").assignmentId'`;
  const row = await database
    .selectFrom("course_lesson_notes as n")
    .innerJoin("course_lessons as l", "l.id", "n.lesson_id")
    .innerJoin("courses as c", "c.id", "l.course_id")
    .select(sql<number>`count(*)::int`.as("count"))
    .where("n.deleted_at", "is", null)
    .where("l.deleted_at", "is", null)
    .where("c.deleted_at", "is", null)
    .where(
      sql<boolean>`exists (
        select 1 from (
          select jsonb_path_query(n.doc, ${path}) as ref
          union all
          select jsonb_path_query(n.published_doc, ${path})
        ) refs
        where refs.ref #>> '{}' = any(${[...assignmentIds]}::text[])
      )`,
    )
    .executeTakeFirst();
  return row?.count ?? 0;
}
