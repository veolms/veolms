import type { ColumnType, Generated } from "kysely";
import type { LessonNoteDoc, LessonNoteStatus } from "@veolms/contracts";

/** A note document as stored: read as the document, written as its JSON. */
type NoteDocColumn = ColumnType<LessonNoteDoc, string, string>;

/**
 * A lesson's notes: the owner's draft and the copy learners read. See the
 * migration `course-lesson-notes`.
 */
export interface CourseLessonNoteTable {
  lesson_id: string;
  doc: NoteDocColumn;
  plain_text: string;
  schema_version: Generated<number>;
  status: LessonNoteStatus;
  published_doc: ColumnType<
    LessonNoteDoc | null,
    string | null | undefined,
    string | null
  >;
  updated_by: string | null;
  created_at: Generated<Date>;
  updated_at: ColumnType<Date, Date | undefined, Date>;
  published_at: Date | null;
  /** Set when the owner removed the notes; Restore clears it. */
  deleted_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
}
