import { useMemo, type ComponentType, type ReactNode } from "react";
import type { LessonNoteDoc } from "@veolms/contracts";
import { noteHeadings } from "@veolms/lesson-notes";
import {
  NOTE_ROOT_CLASS,
  NoteBlockList,
  NoteBlocksProvider,
  type NoteBlocksEnvironment,
  type NoteMediaImageProps,
} from "../blocks";

interface NoteRendererProps {
  doc: LessonNoteDoc;
  /** Draws a picture stored as media; each screen says where it comes from. */
  MediaImage: ComponentType<NoteMediaImageProps>;
  /** Shown beside each heading, for example "Copy link". */
  renderHeadingAction?: (heading: { id: string; text: string }) => ReactNode;
  className?: string;
}

/** A whole lesson note, read-only. */
export function NoteRenderer({
  doc,
  MediaImage,
  renderHeadingAction,
  className = "",
}: NoteRendererProps) {
  const headings = useMemo(() => noteHeadings(doc), [doc]);
  const environment = useMemo<NoteBlocksEnvironment>(
    () => ({ MediaImage, headings, renderHeadingAction }),
    [MediaImage, headings, renderHeadingAction],
  );
  return (
    <NoteBlocksProvider value={environment}>
      <div className={`${NOTE_ROOT_CLASS} ${className}`}>
        <NoteBlockList blocks={doc.blocks} />
      </div>
    </NoteBlocksProvider>
  );
}
