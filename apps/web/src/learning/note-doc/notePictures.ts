import type { LessonNoteDoc } from "@veolms/contracts";
import { noteMediaIds } from "@veolms/lesson-notes";

/**
 * A note's attachments besides the pictures its document draws. Those show
 * in the note itself, so the list under the note does not show them twice.
 * Without a document (a Markdown note) every attachment is kept.
 */
export function attachmentsBesidesPictures<T extends { id: string }>(
  attachments: readonly T[],
  doc: LessonNoteDoc | null | undefined,
): T[] {
  if (!doc) return [...attachments];
  const pictures = new Set(noteMediaIds(doc));
  return attachments.filter((attachment) => !pictures.has(attachment.id));
}
