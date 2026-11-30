import type { LessonNoteDoc } from "@veolms/contracts";
import type { DatabaseExecutor } from "@veolms/database";

/** A lesson's notes row, the draft and the published copy. */
export async function findNote(database: DatabaseExecutor, lessonId: string) {
  return await database
    .selectFrom("course_lesson_notes")
    .selectAll()
    .where("lesson_id", "=", lessonId)
    .executeTakeFirst();
}

/** As `findNote`, holding the row until the transaction ends. */
export async function findNoteForUpdate(
  database: DatabaseExecutor,
  lessonId: string,
) {
  return await database
    .selectFrom("course_lesson_notes")
    .selectAll()
    .where("lesson_id", "=", lessonId)
    .forUpdate()
    .executeTakeFirst();
}

/** A lesson's first draft. False when another save made the row first. */
export async function insertDraft(
  database: DatabaseExecutor,
  values: {
    lessonId: string;
    doc: LessonNoteDoc;
    plainText: string;
    updatedBy: string;
    updatedAt: Date;
  },
): Promise<boolean> {
  const inserted = await database
    .insertInto("course_lesson_notes")
    .values({
      lesson_id: values.lessonId,
      doc: JSON.stringify(values.doc),
      plain_text: values.plainText,
      status: "draft",
      updated_by: values.updatedBy,
      updated_at: values.updatedAt,
    })
    .onConflict((conflict) => conflict.column("lesson_id").doNothing())
    .returning("lesson_id")
    .executeTakeFirst();
  return inserted !== undefined;
}

export async function updateDraft(
  database: DatabaseExecutor,
  values: {
    lessonId: string;
    doc: LessonNoteDoc;
    plainText: string;
    updatedBy: string;
    updatedAt: Date;
  },
) {
  await database
    .updateTable("course_lesson_notes")
    .set({
      doc: JSON.stringify(values.doc),
      plain_text: values.plainText,
      status: "draft",
      updated_by: values.updatedBy,
      updated_at: values.updatedAt,
    })
    .where("lesson_id", "=", values.lessonId)
    .execute();
}

/** Learners' copy becomes `doc`. The draft and its `updated_at` stay. */
export async function publishNote(
  database: DatabaseExecutor,
  values: { lessonId: string; doc: LessonNoteDoc; publishedAt: Date },
) {
  await database
    .updateTable("course_lesson_notes")
    .set({
      published_doc: JSON.stringify(values.doc),
      status: "published",
      published_at: values.publishedAt,
    })
    .where("lesson_id", "=", values.lessonId)
    .execute();
}

/** Removes a lesson's notes. Whether learners could read them before. */
export async function deleteNote(
  database: DatabaseExecutor,
  lessonId: string,
): Promise<{ deleted: boolean; wasPublished: boolean }> {
  const row = await database
    .deleteFrom("course_lesson_notes")
    .where("lesson_id", "=", lessonId)
    .returning("published_at")
    .executeTakeFirst();
  return {
    deleted: row !== undefined,
    wasPublished: Boolean(row?.published_at),
  };
}

/** The copy learners read, if the notes were ever published. */
export async function findPublishedNote(
  database: DatabaseExecutor,
  lessonId: string,
) {
  return await database
    .selectFrom("course_lesson_notes")
    .select(["published_doc", "published_at"])
    .where("lesson_id", "=", lessonId)
    .where("published_doc", "is not", null)
    .executeTakeFirst();
}

/** Of these lessons, the ones whose notes learners can read. */
export async function listLessonIdsWithPublishedNotes(
  database: DatabaseExecutor,
  lessonIds: readonly string[],
): Promise<string[]> {
  if (lessonIds.length === 0) return [];
  const rows = await database
    .selectFrom("course_lesson_notes")
    .select("lesson_id")
    .where("lesson_id", "in", lessonIds)
    .where("published_doc", "is not", null)
    .execute();
  return rows.map((row) => row.lesson_id);
}
