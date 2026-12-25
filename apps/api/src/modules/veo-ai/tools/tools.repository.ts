import type { DatabaseExecutor } from "@veolms/database";
import { OPEN_IMPORT_STATUSES } from "../../media/youtube-import/youtube-import.repository.ts";
import type { LessonFlags } from "./tool-services.ts";
import { UPLOAD_ADDRESS_MINUTES } from "./tool-services.ts";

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

/** The hidden course behind a part sold on its own. */
export async function isPartSoldAlone(
  database: DatabaseExecutor,
  courseId: string,
): Promise<boolean> {
  const row = await database
    .selectFrom("courses")
    .select("unlisted")
    .where("id", "=", courseId)
    .executeTakeFirst();
  return row?.unlisted ?? false;
}

/** The name of a file this person sent, or this course has or gets. */
export async function findFileName(
  database: DatabaseExecutor,
  courseId: string,
  mediaId: string,
  userId: string,
): Promise<string | undefined> {
  const row = await database
    .selectFrom("media_assets as file")
    .select("file.original_filename")
    .where("file.id", "=", mediaId)
    .where((eb) =>
      eb.or([
        eb("file.owner_id", "=", userId),
        eb.exists(
          eb
            .selectFrom("course_lessons as lesson")
            .leftJoin(
              "course_lesson_contents as content",
              "content.lesson_id",
              "lesson.id",
            )
            .leftJoin(
              "lesson_resources as attached",
              "attached.lesson_id",
              "lesson.id",
            )
            .select("lesson.id")
            .where("lesson.course_id", "=", courseId)
            .where((inner) =>
              inner.or([
                inner("lesson.content_media_id", "=", mediaId),
                inner("lesson.thumbnail_media_id", "=", mediaId),
                inner("content.media_id", "=", mediaId),
                inner("attached.media_asset_id", "=", mediaId),
              ]),
            ),
        ),
        eb.exists(
          eb
            .selectFrom("courses as course")
            .select("course.id")
            .where("course.id", "=", courseId)
            .where((inner) =>
              inner.or([
                inner("course.thumbnail_media_id", "=", mediaId),
                inner("course.trailer_media_id", "=", mediaId),
                inner("course.banner_media_id", "=", mediaId),
                inner("course.cover_art_media_id", "=", mediaId),
              ]),
            ),
        ),
        eb.exists(
          eb
            .selectFrom("youtube_import_jobs as job")
            .select("job.id")
            .where("job.course_id", "=", courseId)
            .where("job.media_id", "=", mediaId),
        ),
      ]),
    )
    .executeTakeFirst();
  return row?.original_filename;
}

export async function listOpenImports(
  database: DatabaseExecutor,
  courseId: string,
): Promise<string[]> {
  const rows = await database
    .selectFrom("youtube_import_jobs")
    .select("lesson_id")
    .where("course_id", "=", courseId)
    .where("status", "in", OPEN_IMPORT_STATUSES)
    .execute();
  return rows.flatMap((row) => (row.lesson_id ? [row.lesson_id] : []));
}

/** Where those of these files lie that our own storage keeps.
 * shortcut: a video at Veo Media is not compared, only its upload address's
 * end is waited for; compare it too when Veo Media tells a file's size and
 * mark. */
export async function listStoredKeys(
  database: DatabaseExecutor,
  mediaIds: readonly string[],
): Promise<{ id: string; storage_key: string }[]> {
  if (mediaIds.length === 0) return [];
  return await database
    .selectFrom("media_assets")
    .select(["id", "storage_key"])
    .where("id", "in", [...mediaIds])
    .where("storage_provider", "=", "s3")
    .execute();
}

/** The names of those files that are still on their way, or that an AI app of
 * this person got an upload address for while it can still be used. */
export async function listJustSent(
  database: DatabaseExecutor,
  mediaIds: readonly string[],
  userId: string,
): Promise<string[]> {
  if (mediaIds.length === 0) return [];
  const calls = await database
    .selectFrom("veo_ai_tool_calls")
    .select("touched_ids")
    .where("user_id", "=", userId)
    .where("action", "=", "upload_link")
    .where(
      "created_at",
      ">",
      new Date(Date.now() - UPLOAD_ADDRESS_MINUTES * 60_000),
    )
    .execute();
  const sent = calls.flatMap((call) => call.touched_ids);
  const files = await database
    .selectFrom("media_assets")
    .select("original_filename")
    .where("id", "in", [...mediaIds])
    .where((eb) =>
      eb.or([
        eb("status", "=", "uploading"),
        ...(sent.length > 0 ? [eb("id", "in", sent)] : []),
      ]),
    )
    .execute();
  return files.map((file) => file.original_filename);
}
