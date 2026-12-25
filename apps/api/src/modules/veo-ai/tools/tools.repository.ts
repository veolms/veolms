import type { DatabaseExecutor } from "@veolms/database";
import type { LessonFlags } from "./tool-services.ts";

/** Which of these lessons have subtitles, notes, a quiz, a lab. */
export async function listLessonFlags(
  database: DatabaseExecutor,
  lessonIds: readonly string[],
): Promise<LessonFlags> {
  if (lessonIds.length === 0)
    return {
      subtitles: new Set(),
      notes: new Set(),
      quizzes: new Set(),
      labs: new Set(),
    };
  const ids = [...lessonIds];
  const [subtitles, notes, quizzes, labs] = await Promise.all([
    database
      .selectFrom("lesson_subtitles as s")
      // Only subtitles made for the lesson's video as it is now.
      .innerJoin("course_lessons as l", (join) =>
        join
          .onRef("l.id", "=", "s.lesson_id")
          .onRef("l.content_media_id", "=", "s.media_asset_id"),
      )
      .select("s.lesson_id")
      .where("s.lesson_id", "in", ids)
      .execute(),
    // A draft note counts: it is work a person already started.
    database
      .selectFrom("course_lesson_notes")
      .select("lesson_id")
      .where("lesson_id", "in", ids)
      .where("deleted_at", "is", null)
      .execute(),
    database
      .selectFrom("quiz_assignments as assignment")
      .innerJoin("quizzes as quiz", "quiz.id", "assignment.quiz_id")
      .select("assignment.lesson_id")
      .where("assignment.lesson_id", "in", ids)
      .where("assignment.deleted_at", "is", null)
      .where("quiz.deleted_at", "is", null)
      .execute(),
    database
      .selectFrom("coding_assignments as assignment")
      .innerJoin(
        "coding_exercises as exercise",
        "exercise.id",
        "assignment.exercise_id",
      )
      .select("assignment.lesson_id")
      .where("assignment.lesson_id", "in", ids)
      .where("exercise.deleted_at", "is", null)
      .execute(),
  ]);
  const set = (rows: { lesson_id: string | null }[]) =>
    new Set(rows.flatMap((row) => (row.lesson_id ? [row.lesson_id] : [])));
  return {
    subtitles: set(subtitles),
    notes: set(notes),
    quizzes: set(quizzes),
    labs: set(labs),
  };
}

/** The quiz attached to a lecture now, if any (one per lecture). */
export async function findLessonQuizId(
  database: DatabaseExecutor,
  courseId: string,
  lessonId: string,
): Promise<string | null> {
  const row = await database
    .selectFrom("quiz_assignments as assignment")
    .innerJoin("quizzes as quiz", "quiz.id", "assignment.quiz_id")
    .select("assignment.quiz_id")
    .where("assignment.course_id", "=", courseId)
    .where("assignment.lesson_id", "=", lessonId)
    .where("assignment.deleted_at", "is", null)
    .where("quiz.deleted_at", "is", null)
    .executeTakeFirst();
  return row?.quiz_id ?? null;
}

/**
 * Prompts of the newest version of the quiz attached to a lecture, published
 * or not: its editable copy, or a hidden draft quiz. A save writes there, so
 * the same questions sent twice are caught as repeats.
 */
export async function listLessonQuizLatestPrompts(
  database: DatabaseExecutor,
  courseId: string,
  lessonId: string,
): Promise<string[]> {
  const rows = await database
    .selectFrom("quiz_assignments as assignment")
    .innerJoin("quizzes as quiz", "quiz.id", "assignment.quiz_id")
    .innerJoin("quiz_versions as version", "version.quiz_id", "quiz.id")
    .innerJoin(
      "quiz_questions as question",
      "question.quiz_version_id",
      "version.id",
    )
    .select("question.prompt")
    .where("assignment.course_id", "=", courseId)
    .where("assignment.lesson_id", "=", lessonId)
    .where("assignment.deleted_at", "is", null)
    .where("quiz.deleted_at", "is", null)
    .where("question.deleted_at", "is", null)
    .where("version.version_number", "=", (eb) =>
      eb
        .selectFrom("quiz_versions as newest")
        .select((inner) => inner.fn.max("newest.version_number").as("max"))
        .whereRef("newest.quiz_id", "=", "quiz.id"),
    )
    .execute();
  return rows.map((row) => row.prompt);
}

export async function findStaffName(
  database: DatabaseExecutor,
  userId: string,
): Promise<string> {
  const row = await database
    .selectFrom("users")
    .select("display_name")
    .where("id", "=", userId)
    .executeTakeFirstOrThrow();
  return row.display_name;
}

/** A deleted section, lesson or file of this course. */
export async function findDeletedPart(
  database: DatabaseExecutor,
  courseId: string,
  kind: "section" | "lesson" | "resource",
  id: string,
): Promise<{ title: string; shown: boolean } | undefined> {
  if (kind === "section") {
    const section = await database
      .selectFrom("course_sections")
      .select("title")
      .where("id", "=", id)
      .where("course_id", "=", courseId)
      .where("deleted_at", "is not", null)
      .executeTakeFirst();
    return section && { title: section.title, shown: true };
  }
  if (kind === "lesson")
    return await database
      .selectFrom("course_lessons")
      .select(["title", "is_published as shown"])
      .where("id", "=", id)
      .where("course_id", "=", courseId)
      .where("deleted_at", "is not", null)
      .executeTakeFirst();
  return await database
    .selectFrom("lesson_resources as file")
    .innerJoin("course_lessons as lesson", "lesson.id", "file.lesson_id")
    .select(["file.title", "lesson.is_published as shown"])
    .where("file.id", "=", id)
    .where("lesson.course_id", "=", courseId)
    .where("file.deleted_at", "is not", null)
    .executeTakeFirst();
}
