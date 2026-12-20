import {
  useCallback,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import type {
  LessonNoteDoc,
  NoteLabBlock,
  NoteQuizBlock,
} from "@veolms/contracts";
import {
  noteHasIdeas,
  noteHeadings,
  noteIdeaNumbers,
} from "@veolms/lesson-notes";
import {
  NOTE_IDEAS_ROOT_CLASS,
  NOTE_ROOT_CLASS,
  NoteBlockList,
  NoteBlocksProvider,
  type NoteBlocksEnvironment,
  type NoteMediaImageProps,
} from "../blocks";
import { NotePictureViewer } from "./NotePictureViewer";
import { collectNotePictures, type NotePicture } from "./notePictures";

interface NoteRendererProps {
  doc: LessonNoteDoc;
  /** Draws a picture stored as media; each screen says where it comes from. */
  MediaImage: ComponentType<NoteMediaImageProps>;
  /** Shown beside each heading, for example "Copy link". */
  renderHeadingAction?: (heading: { id: string; text: string }) => ReactNode;
  /** Put before each heading's id and its contents link (`NoteBlocksEnvironment`). */
  headingIdPrefix?: string;
  /** Draws a quiz or lab block (`NoteBlocksEnvironment`). */
  renderLinkBlock?: (block: NoteQuizBlock | NoteLabBlock) => ReactNode;
  className?: string;
}

/** A whole lesson note, read-only. Its pictures open full screen. */
export function NoteRenderer({
  doc,
  MediaImage,
  renderHeadingAction,
  headingIdPrefix,
  renderLinkBlock,
  className = "",
}: NoteRendererProps) {
  const headings = useMemo(() => noteHeadings(doc), [doc]);
  const ideas = useMemo(
    () => (noteHasIdeas(doc) ? noteIdeaNumbers(doc) : undefined),
    [doc],
  );
  const rootRef = useRef<HTMLDivElement>(null);
  const [viewer, setViewer] = useState<{
    pictures: NotePicture[];
    index: number;
  } | null>(null);
  // The note's pictures are read when one is opened, so previous / next
  // follow what is drawn now (a fold opened since, a picture loaded since).
  const openPicture = useCallback((trigger: HTMLElement) => {
    const root = rootRef.current;
    if (!root) return;
    const pictures = collectNotePictures(root);
    const index = pictures.findIndex((picture) => picture.trigger === trigger);
    if (index >= 0) setViewer({ pictures, index });
  }, []);
  // The same element each render: opening or moving through the viewer
  // never draws the note again.
  const body = useMemo(
    () => <NoteBlockList blocks={doc.blocks} />,
    [doc.blocks],
  );
  const closeViewer = useCallback(() => setViewer(null), []);
  const showPicture = useCallback(
    (index: number) =>
      setViewer((current) => (current ? { ...current, index } : current)),
    [],
  );
  const environment = useMemo<NoteBlocksEnvironment>(
    () => ({
      MediaImage,
      headings,
      renderHeadingAction,
      headingIdPrefix,
      renderLinkBlock,
      ideas,
      openPicture,
    }),
    [
      MediaImage,
      headings,
      renderHeadingAction,
      headingIdPrefix,
      renderLinkBlock,
      ideas,
      openPicture,
    ],
  );
  return (
    <NoteBlocksProvider value={environment}>
      <div
        ref={rootRef}
        className={`${ideas ? NOTE_IDEAS_ROOT_CLASS : NOTE_ROOT_CLASS} ${className}`}
      >
        {body}
      </div>
      {viewer ? (
        <NotePictureViewer
          pictures={viewer.pictures}
          index={viewer.index}
          onIndex={showPicture}
          onClose={closeViewer}
        />
      ) : null}
    </NoteBlocksProvider>
  );
}
