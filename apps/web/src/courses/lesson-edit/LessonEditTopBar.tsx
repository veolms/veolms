import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { ArrowLeftIcon as ArrowLeft } from "@phosphor-icons/react/ArrowLeft";
import { ArrowSquareOutIcon as ArrowSquareOut } from "@phosphor-icons/react/ArrowSquareOut";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { FloppyDiskIcon as FloppyDisk } from "@phosphor-icons/react/FloppyDisk";
import { PencilSimpleIcon as PencilSimple } from "@phosphor-icons/react/PencilSimple";
import { buttonClassName } from "../../components/Button";
import { StatusWord } from "../../components/lesson-editor/chips";
import { LESSON_EDITOR_HAIRLINE } from "../../components/lesson-editor/partIdentity";
import { StateButton } from "../../components/StateButton";
import { UnsavedDot } from "./LessonEditSideList";

/** A top bar action without a fill ("Curriculum"). */
const QUIET_ACTION =
  "inline-flex h-8.5 shrink-0 items-center gap-1.75 rounded-lg px-3 text-[0.84rem] font-semibold whitespace-nowrap text-(--text-secondary) no-underline transition-colors motion-reduce:transition-none hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)";

export interface LessonEditTopBarProps {
  /** The course's curriculum, with this lesson in view. */
  curriculumHref: string;
  /** False keeps the page (unsaved notes the owner chose to keep). */
  confirmLeave: () => boolean;
  title: string;
  savedTitle: string;
  canEditTitle: boolean;
  onTitleChange: (title: string) => void;
  /** The title on screen is not saved. */
  titleUnsaved: boolean;
  isPublished: boolean;
  /** The lesson as learners open it; none for a lesson not numbered yet. */
  previewHref: string | null;
  dirty: boolean;
  isSaving: boolean;
  onSave: () => void;
  /** The parts menu, below 1024 px. */
  partMenu: ReactNode;
}

/**
 * The page's top bar: back to the curriculum, the lesson's title (edited
 * in place), its status, Preview as learner and Save lesson.
 */
export function LessonEditTopBar({
  curriculumHref,
  confirmLeave,
  title,
  savedTitle,
  canEditTitle,
  onTitleChange,
  titleUnsaved,
  isPublished,
  previewHref,
  dirty,
  isSaving,
  onSave,
  partMenu,
}: LessonEditTopBarProps) {
  const [editingTitle, setEditingTitle] = useState(false);

  return (
    <header
      className={`flex h-14 shrink-0 items-center gap-2 border-b sm:gap-3 bg-(--header) pr-3 pl-2.5 ${LESSON_EDITOR_HAIRLINE}`}
    >
      {partMenu}
      <Link
        to={curriculumHref}
        title="Back to the curriculum"
        onClick={(event) => {
          if (!confirmLeave()) event.preventDefault();
        }}
        className={QUIET_ACTION}
      >
        <ArrowLeft size={16} weight="bold" aria-hidden="true" />
        <span className="max-sm:sr-only">Curriculum</span>
      </Link>
      <span
        aria-hidden="true"
        className="h-5 w-px shrink-0 bg-[color-mix(in_srgb,var(--text)_9%,transparent)]"
      />
      <div className="flex min-w-0 flex-1 items-center gap-3">
        {editingTitle ? (
          <input
            autoFocus
            aria-label="Lesson title"
            value={title}
            maxLength={255}
            onChange={(event) => onTitleChange(event.target.value)}
            onBlur={() => setEditingTitle(false)}
            onKeyDown={(event) => {
              if (event.key === "Enter") setEditingTitle(false);
              if (event.key === "Escape") {
                onTitleChange(savedTitle);
                setEditingTitle(false);
              }
            }}
            className="h-8 w-full min-w-0 flex-1 rounded-lg border-2 border-(--accent) bg-(--canvas) px-2.5 text-base font-bold text-(--text) outline-none"
          />
        ) : (
          <h1 className="m-0 flex min-w-0 items-center gap-1.5 text-base font-bold text-(--text)">
            <span className="truncate">{title || "Untitled lesson"}</span>
            <UnsavedDot show={titleUnsaved} />
            {canEditTitle ? (
              <button
                type="button"
                aria-label="Edit lesson title"
                title="Edit lesson title"
                onClick={() => setEditingTitle(true)}
                className="inline-grid h-8 w-8 shrink-0 cursor-pointer place-items-center rounded-lg text-(--text-secondary) transition-colors motion-reduce:transition-none hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--accent)"
              >
                <PencilSimple size={16} weight="bold" aria-hidden="true" />
              </button>
            ) : null}
          </h1>
        )}
        {/* On a phone the word is read, not shown: the bar has no room. */}
        <span className="flex shrink-0 max-sm:sr-only">
          {isPublished ? (
            <StatusWord tone="live">Published</StatusWord>
          ) : (
            <StatusWord tone="draft">Draft</StatusWord>
          )}
        </span>
      </div>
      {previewHref ? (
        <a
          href={previewHref}
          target="_blank"
          rel="noopener noreferrer"
          data-control-radius-action
          // On a phone the title being edited takes its room.
          className={buttonClassName({
            variant: "helper",
            elevation: "flat",
            className: `h-8.5 px-3 text-[0.84rem] whitespace-nowrap ${editingTitle ? "max-sm:hidden" : ""}`,
          })}
        >
          <ArrowSquareOut size={16} weight="bold" aria-hidden="true" />
          <span className="max-md:sr-only">Preview as learner</span>
        </a>
      ) : null}
      {/* With nothing to save it reads "All saved", still the one button
          named "Save lesson". On a phone it is a 44 px square, icon only
          (a floppy disk, or a tick once saved): easy to tap, and the
          lesson title and its pencil keep their room. */}
      <StateButton
        className="h-8.5 px-3 text-[0.84rem] max-sm:size-11 max-sm:shrink-0 max-sm:px-0"
        labelClassName="max-sm:sr-only"
        resting={!dirty && !isSaving}
        busy={isSaving}
        activeLabel="Save lesson"
        restingLabel="All saved"
        busyLabel="Saving…"
        name="Save lesson"
        activeIcon={FloppyDisk}
        restingIcon={Check}
        onClick={onSave}
      />
    </header>
  );
}
