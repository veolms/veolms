import { createContext, useContext, type ReactNode } from "react";
import type { LearningThreadAttachmentSummary } from "@veolms/contracts";
import type { NoteMediaImageProps } from "../../lesson-notes/blocks";

/** The attachments of the note being drawn, which its pictures come from. */
const NoteAttachmentsContext = createContext<
  readonly LearningThreadAttachmentSummary[]
>([]);

export function NoteAttachmentsProvider({
  attachments,
  children,
}: {
  attachments: readonly LearningThreadAttachmentSummary[];
  children: ReactNode;
}) {
  return (
    <NoteAttachmentsContext.Provider value={attachments}>
      {children}
    </NoteAttachmentsContext.Provider>
  );
}

/**
 * A raster picture of a learner's note: the note's attachment its document
 * names by id, at the address the note's answer gave. One the note no
 * longer has (the learner deleted the upload) keeps its place, named by
 * its alt text.
 */
export function NoteAttachmentImage({
  mediaId,
  alt,
  className = "",
}: NoteMediaImageProps) {
  const attachments = useContext(NoteAttachmentsContext);
  const attachment = attachments.find(({ id }) => id === mediaId);
  if (!attachment) {
    return (
      <span
        role="img"
        aria-label={alt}
        className={`block aspect-video w-full rounded-md bg-(--note-default-bg) ${className}`}
      />
    );
  }
  return (
    <img
      src={attachment.fileUrl}
      alt={alt}
      // The picture's own size, when it is known, holds its space while it
      // loads.
      width={attachment.width ?? undefined}
      height={attachment.height ?? undefined}
      loading="lazy"
      decoding="async"
      className={className}
    />
  );
}
