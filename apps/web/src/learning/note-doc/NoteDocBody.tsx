import type {
  LearningThreadAttachmentSummary,
  LessonNoteDoc,
} from "@veolms/contracts";
import { NoteRenderer } from "../../lesson-notes/reader/NoteRenderer";
import {
  NoteAttachmentImage,
  NoteAttachmentsProvider,
} from "./NoteAttachmentImage";

export interface NoteDocBodyProps {
  doc: LessonNoteDoc;
  /** The note's attachments: its raster pictures are drawn from them. */
  attachments: readonly LearningThreadAttachmentSummary[];
  /** Names the note for a screen reader, as `DiscussionMarkdown`'s label does. */
  label: string;
  /**
   * Put before each heading's id and its contents link, so two notes on one
   * page never share a heading id.
   */
  headingIdPrefix: string;
  className?: string;
}

/**
 * A learner's note written in the notes editor, drawn as it was written
 * with the lesson-notes reader. Loaded on its own (`NoteDocBodyLazy`).
 */
export default function NoteDocBody({
  doc,
  attachments,
  label,
  headingIdPrefix,
  className = "",
}: NoteDocBodyProps) {
  return (
    <NoteAttachmentsProvider attachments={attachments}>
      <div role="document" aria-label={label} className={className}>
        <NoteRenderer
          doc={doc}
          MediaImage={NoteAttachmentImage}
          headingIdPrefix={headingIdPrefix}
        />
      </div>
    </NoteAttachmentsProvider>
  );
}
