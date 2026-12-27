import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ArrowLeftIcon as ArrowLeft } from "@phosphor-icons/react/ArrowLeft";
import { NotebookIcon as Notebook } from "@phosphor-icons/react/Notebook";
import type { NoteLabBlock, NoteQuizBlock } from "@veolms/contracts";
import { noteHeadings } from "@veolms/lesson-notes";
import { Button } from "../../components/Button";
import { LoadingSpinnerIcon } from "../../components/LoadingSpinner";
import { isNetworkFailure } from "../../lib/offline-data";
import { useLearnerLessonNote } from "../../services/lesson-notes";
import { useEmbedMode } from "../../shell/embedMode";
import {
  CopyNoteLinkButton,
  NoteLinkAnnouncerContext,
} from "./CopyNoteLinkButton";
import {
  LearnerNoteMediaContext,
  LearnerNoteMediaImage,
} from "./LearnerNoteMediaImage";
import { LearnerLinkBlock } from "./LearnerLinkBlock";
import { NoteRenderer } from "./NoteRenderer";
import { NotesToc } from "./NotesToc";
import { useActiveNoteHeading } from "./useActiveNoteHeading";
import { useNoteHeadingLinks } from "./useNoteHeadingLinks";
import { holdPageReload } from "../../lib/chunk-reload";

const HAIRLINE = "border-[color-mix(in_srgb,var(--text)_9%,transparent)]";
const GUTTER = "px-3.5 sm:px-6 lg:px-8";

export interface NotesStageProps {
  /** The course's id (uuid). */
  courseId: string | undefined;
  /** The course's address name, for links to the full lab. */
  courseSlug?: string;
  /** The lesson's id (uuid). */
  lessonId: string | undefined;
  lessonTitle: string;
  onBackToVideo: () => void;
  /**
   * The server refused the notes because the learner may not open this
   * lesson: the lesson's own locked state is shown instead.
   */
  onAccessRefused: () => void;
}

function NotesStageBar({
  lessonTitle,
  onBackToVideo,
  showCopyLink,
}: {
  lessonTitle: string;
  onBackToVideo: () => void;
  showCopyLink: boolean;
}) {
  // The panel has its own way back to the lesson.
  const embedded = useEmbedMode();
  return (
    <header className={`flex min-h-13 items-center gap-2 sm:gap-3 ${GUTTER}`}>
      {embedded ? null : (
        <button
          type="button"
          onClick={onBackToVideo}
          // Pulled left by its own padding so the arrow, not the hover area,
          // lines up with the notes below (as the quiz stage's bar does).
          className="-ml-2 inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-[0.8125rem]! font-semibold! text-(--text-secondary) transition-colors hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) active:scale-[0.98]"
        >
          <ArrowLeft size={15} weight="bold" aria-hidden="true" />
          <span>Back to video</span>
        </button>
      )}
      <p className="hidden min-w-0 items-center gap-1.5 text-[0.8125rem] font-medium text-(--muted) min-[480px]:flex">
        {embedded ? null : (
          <span
            aria-hidden="true"
            className={`mr-1.5 h-4 border-l ${HAIRLINE}`}
          />
        )}
        <Notebook
          size={15}
          weight="bold"
          aria-hidden="true"
          className="shrink-0 text-(--accent-ink,var(--accent))"
        />
        <span className="truncate font-semibold text-(--text-secondary)">
          {lessonTitle ? `${lessonTitle} · Notes` : "Lesson notes"}
        </span>
      </p>
      {showCopyLink ? (
        <div className="ml-auto flex shrink-0 items-center">
          <CopyNoteLinkButton variant="bar" />
        </div>
      ) : null}
    </header>
  );
}

function NotesStageMessage({
  visual,
  title,
  children,
  actions,
  role,
  label,
}: {
  visual?: ReactNode;
  title?: string;
  children?: ReactNode;
  actions?: ReactNode;
  role: "status" | "alert";
  label?: string;
}) {
  return (
    <div
      className={`mx-auto flex w-full max-w-2xl flex-1 flex-col items-center justify-center py-10 text-center sm:py-12 ${GUTTER}`}
    >
      <div role={role} aria-label={label} className="grid justify-items-center">
        {visual}
        {title ? (
          <h2
            className={`text-base font-bold text-(--text) sm:text-lg ${visual ? "mt-4" : ""}`}
          >
            {title}
          </h2>
        ) : null}
        {children ? (
          <p className="mt-1.5 max-w-md text-sm leading-relaxed text-(--text-secondary)">
            {children}
          </p>
        ) : null}
      </div>
      {actions ? (
        <div className="mt-5 flex flex-wrap justify-center gap-2.5">
          {actions}
        </div>
      ) : null}
    </div>
  );
}

/**
 * The lesson's notes, in the video's place: `?view=notes`. A bar with the
 * way back to the video, the note in a readable column, and on a wide
 * screen the note's headings beside it. Loaded on demand (its own chunk).
 */
export default function NotesStage({
  courseId,
  courseSlug,
  lessonId,
  lessonTitle,
  onBackToVideo,
  onAccessRefused,
}: NotesStageProps) {
  // An open lesson: the page is not reloaded under it (chunk-reload.ts).
  useEffect(() => holdPageReload(), []);
  const note = useLearnerLessonNote(courseId, lessonId);
  const embedded = useEmbedMode();
  const status = note.error?.status;
  const refused = status === 401 || status === 403;
  useEffect(() => {
    if (refused) onAccessRefused();
  }, [onAccessRefused, refused]);

  const doc = note.data?.doc;
  const headings = useMemo(() => (doc ? noteHeadings(doc) : []), [doc]);
  const containerRef = useRef<HTMLDivElement>(null);
  const noteRootRef = useRef<HTMLElement>(null);
  useNoteHeadingLinks(containerRef, noteRootRef, Boolean(doc));
  const activeHeadingId = useActiveNoteHeading(
    noteRootRef,
    headings,
    Boolean(doc),
  );
  const renderHeadingAction = useCallback(
    (heading: { id: string; text: string }) => (
      <CopyNoteLinkButton
        variant="heading"
        headingId={heading.id}
        headingText={heading.text}
      />
    ),
    [],
  );
  // The stage's one live region: always in the page, so a screen reader
  // hears what is put in it. Emptied first, so a second copy is read too.
  const [announcement, setAnnouncement] = useState("");
  const announceTimer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (announceTimer.current !== null) {
        window.clearTimeout(announceTimer.current);
      }
    },
    [],
  );
  const announce = useCallback((message: string) => {
    setAnnouncement("");
    if (announceTimer.current !== null) {
      window.clearTimeout(announceTimer.current);
    }
    announceTimer.current = window.setTimeout(
      () => setAnnouncement(message),
      50,
    );
  }, []);
  const mediaContext = useMemo(
    () => ({ courseId, lessonId }),
    [courseId, lessonId],
  );

  const renderLinkBlock = useCallback(
    (block: NoteQuizBlock | NoteLabBlock) =>
      courseId && lessonId ? (
        <LearnerLinkBlock
          block={block}
          courseId={courseId}
          courseSlug={courseSlug}
          lessonId={lessonId}
        />
      ) : null,
    [courseId, courseSlug, lessonId],
  );

  if (refused) return null;

  let body: ReactNode;
  if (doc) {
    body = (
      <div
        ref={containerRef}
        className={`mx-auto grid w-full max-w-6xl gap-10 pt-2 pb-14 ${GUTTER} @4xl/notes:grid-cols-[minmax(0,1fr)_13rem]`}
      >
        <article
          ref={noteRootRef}
          aria-label="Lesson notes"
          className="mx-auto w-full max-w-3xl min-w-0"
        >
          <LearnerNoteMediaContext.Provider value={mediaContext}>
            <NoteRenderer
              doc={doc}
              MediaImage={LearnerNoteMediaImage}
              renderHeadingAction={renderHeadingAction}
              renderLinkBlock={renderLinkBlock}
            />
          </LearnerNoteMediaContext.Provider>
        </article>
        <aside className="hidden @4xl/notes:block">
          <div className="sticky top-6 max-h-[calc(100vh-3rem)] overflow-y-auto [scrollbar-width:thin]">
            <NotesToc headings={headings} activeId={activeHeadingId} />
          </div>
        </aside>
      </div>
    );
  } else if (note.isPending) {
    body = (
      <NotesStageMessage
        role="status"
        label="Loading lesson notes"
        visual={
          <span className="text-(--muted)">
            <LoadingSpinnerIcon size={26} />
          </span>
        }
      />
    );
  } else if (note.error?.code === "NOTES_NOT_PUBLISHED") {
    body = (
      <NotesStageMessage
        role="status"
        visual={
          <span className="grid size-14 place-items-center rounded-2xl bg-[color-mix(in_srgb,var(--accent)_12%,transparent)] text-(--accent-ink,var(--accent))">
            <Notebook size={28} weight="duotone" aria-hidden="true" />
          </span>
        }
        title="No notes for this lesson yet"
        actions={
          embedded ? undefined : (
            <Button type="button" onClick={onBackToVideo}>
              Back to video
            </Button>
          )
        }
      >
        When the course author adds notes, you will read them here.
      </NotesStageMessage>
    );
  } else {
    body = (
      <NotesStageMessage
        role="alert"
        title={
          isNetworkFailure(note.error)
            ? "These notes need the internet"
            : "The notes could not be loaded"
        }
        actions={
          <Button type="button" onClick={() => void note.refetch()}>
            Try again
          </Button>
        }
      >
        {isNetworkFailure(note.error)
          ? "They are not saved on this device. Connect and try again."
          : note.error?.message}
      </NotesStageMessage>
    );
  }

  return (
    <section
      aria-label="Lesson notes"
      data-notes-stage=""
      className={`@container/notes relative flex w-full min-w-0 flex-col border-b ${HAIRLINE} text-(--text) sm:min-h-120`}
    >
      <NoteLinkAnnouncerContext.Provider value={announce}>
        <NotesStageBar
          lessonTitle={lessonTitle}
          onBackToVideo={onBackToVideo}
          showCopyLink={Boolean(doc)}
        />
        {body}
      </NoteLinkAnnouncerContext.Provider>
      <p role="status" className="sr-only">
        {announcement}
      </p>
    </section>
  );
}
