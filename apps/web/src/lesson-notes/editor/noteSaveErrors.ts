import {
  LESSON_NOTE_MAX_BYTES,
  lessonNoteDocSchema,
  type LessonNoteDoc,
} from "@veolms/contracts";
import {
  LESSON_NOTE_MAX_DEPTH,
  noteByteSize,
  noteDocDepth,
} from "@veolms/lesson-notes";
import { getApiError } from "../../lib/api-error";

const TOO_LARGE = `These notes are too large to save (the limit is ${LESSON_NOTE_MAX_BYTES / 1_000_000} MB). Take out some pictures or split the notes over two lessons.`;

/**
 * The same checks the server makes, before the notes are sent, so a
 * problem is named at once. Null when the notes can be saved.
 */
export function checkNotesBeforeSave(doc: LessonNoteDoc): string | null {
  if (noteDocDepth(doc) > LESSON_NOTE_MAX_DEPTH) {
    return `These notes nest blocks more than ${LESSON_NOTE_MAX_DEPTH} levels deep. Move some blocks out of their toggles, lists or columns.`;
  }
  if (noteByteSize(doc) > LESSON_NOTE_MAX_BYTES) return TOO_LARGE;
  const parsed = lessonNoteDocSchema.safeParse(doc);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return `These notes cannot be saved yet: ${issue?.message ?? "something in them is not allowed"}${issue?.path.length ? ` (at ${issue.path.join(" › ")})` : ""}.`;
  }
  return null;
}

/** A failed save, publish or delete, in words for the owner. */
export function notesErrorMessage(error: unknown): string {
  const apiError = getApiError(error);
  switch (apiError.code) {
    case "NOTES_TOO_LARGE":
      return TOO_LARGE;
    case "NOTES_INVALID":
      return `These notes could not be saved: ${apiError.message}`;
    case "INVALID_MEDIA":
      return "A picture in these notes is missing or cannot be used. Take it out and add it again.";
    case "NOTES_NOT_FOUND":
      return "There are no saved notes to publish yet. Save them first.";
    default:
      return apiError.message;
  }
}
