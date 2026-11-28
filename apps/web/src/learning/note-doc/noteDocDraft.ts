import {
  LEARNING_NOTE_CONTENT_MAX_LENGTH,
  lessonNoteDocSchema,
  type LearningThreadAttachmentSummary,
  type LessonNoteDoc,
} from "@veolms/contracts";
import {
  cutText,
  noteMarkdownDigest,
  noteMediaIds,
  notePlainText,
} from "@veolms/lesson-notes";
import {
  isDiscussionContent,
  type DiscussionDraft,
} from "../discussion-editor/types";

/**
 * A note being written in the notes editor, as the composer keeps it: the
 * document and the attachments its pictures are drawn from, beside the
 * Markdown digest and the words the server will store with it, so the
 * composer can tell whether there is anything to post as it does for any
 * draft. Attachments the document no longer names are left out.
 */
export function createNoteDocDraft(
  doc: LessonNoteDoc,
  attachments: readonly LearningThreadAttachmentSummary[],
): DiscussionDraft {
  const pictures = new Set(noteMediaIds(doc));
  return {
    format: "markdown",
    markdown: noteMarkdownDigest(doc, LEARNING_NOTE_CONTENT_MAX_LENGTH),
    plainText: cutText(notePlainText(doc), LEARNING_NOTE_CONTENT_MAX_LENGTH),
    noteDoc: doc,
    noteAttachments: attachments.filter((attachment) =>
      pictures.has(attachment.id),
    ),
  };
}

/** A note with nothing written in it yet. */
export function createEmptyNoteDocDraft(): DiscussionDraft {
  return createNoteDocDraft({ schemaVersion: 1, blocks: [] }, []);
}

/** A note draft read back from the tab's storage, still a valid note. */
export function isStoredNoteDocDraft(value: unknown): value is DiscussionDraft {
  if (!isDiscussionContent(value)) return false;
  const { noteDoc, noteAttachments } = value;
  return (
    (noteAttachments === undefined || Array.isArray(noteAttachments)) &&
    lessonNoteDocSchema.safeParse(noteDoc).success
  );
}
