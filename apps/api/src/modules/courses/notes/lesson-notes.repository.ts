import type { LessonNoteDoc } from "@veolms/contracts";
import type { DatabaseExecutor } from "@veolms/database";

/** A lesson's notes row, the draft and the published copy. */
export async function findNote(database: DatabaseExecutor, lessonId: string) {
  return await database
    .selectFrom("course_lesson_notes")
    .selectAll()
    .where("lesson_id", "=", lessonId)
    .where("deleted_at", "is", null)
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
    .where("deleted_at", "is", null)
    .forUpdate()
    .executeTakeFirst();
}

/**
 * A lesson's first draft, or fresh notes over removed ones (nothing of the
 * removed notes is kept). False when another save made the row first.
 */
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
    .onConflict((conflict) =>
      conflict
        .column("lesson_id")
        .doUpdateSet({
          doc: JSON.stringify(values.doc),
          plain_text: values.plainText,
          status: "draft",
          published_doc: null,
          published_at: null,
          updated_by: values.updatedBy,
          created_at: values.updatedAt,
          updated_at: values.updatedAt,
          deleted_at: null,
        })
        // Only over removed notes: live notes are never overwritten.
        .where("course_lesson_notes.deleted_at", "is not", null),
    )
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

/**
 * Removes a lesson's notes (they stay, marked removed, so Restore can bring
 * them back). `deletedAt` is when; null when there were none. Whether
 * learners could read them before.
 */
export async function deleteNote(
  database: DatabaseExecutor,
  lessonId: string,
  deletedAt: Date,
): Promise<{ deletedAt: Date | null; wasPublished: boolean }> {
  const row = await database
    .updateTable("course_lesson_notes")
    .set({ deleted_at: deletedAt })
    .where("lesson_id", "=", lessonId)
    .where("deleted_at", "is", null)
    .returning("published_at")
    .executeTakeFirst();
  return {
    deletedAt: row ? deletedAt : null,
    wasPublished: Boolean(row?.published_at),
  };
}

/**
 * Brings back notes removed at exactly `deletedAt`. Undefined when there is
 * no such removed row; otherwise whether learners can read them again.
 */
export async function restoreNote(
  database: DatabaseExecutor,
  lessonId: string,
  deletedAt: Date,
): Promise<{ wasPublished: boolean } | undefined> {
  const row = await database
    .updateTable("course_lesson_notes")
    .set({ deleted_at: null })
    .where("lesson_id", "=", lessonId)
    .where("deleted_at", "=", deletedAt)
    .returning("published_doc")
    .executeTakeFirst();
  return row ? { wasPublished: row.published_doc !== null } : undefined;
}

/** Whether the lesson has notes the owner removed (at any time). */
export async function findRemovedNote(
  database: DatabaseExecutor,
  lessonId: string,
) {
  return await database
    .selectFrom("course_lesson_notes")
    .select("deleted_at")
    .where("lesson_id", "=", lessonId)
    .executeTakeFirst();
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
    .where("deleted_at", "is", null)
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
    .where("deleted_at", "is", null)
    .where("published_doc", "is not", null)
    .execute();
  return rows.map((row) => row.lesson_id);
}
