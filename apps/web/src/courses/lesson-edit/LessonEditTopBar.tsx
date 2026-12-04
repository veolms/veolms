import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { ArrowSquareOutIcon as ArrowSquareOut } from "@phosphor-icons/react/ArrowSquareOut";
import { CaretRightIcon as CaretRight } from "@phosphor-icons/react/CaretRight";
import { PencilSimpleIcon as PencilSimple } from "@phosphor-icons/react/PencilSimple";
import { Button } from "../../components/Button";
import { LoadingSpinnerIcon } from "../../components/LoadingSpinner";
import { UnsavedDot } from "./LessonEditSideList";

const PILL =
  "inline-flex h-6 shrink-0 items-center rounded-md px-2 text-[0.72rem] font-bold";

export interface LessonEditTopBarProps {
  courseTitle: string;
  sectionTitle: string;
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
  isPreview: boolean;
  /** The lesson as learners open it; none for a lesson not numbered yet. */
  previewHref: string | null;
  dirty: boolean;
  isSaving: boolean;
  onSave: () => void;
  /** The parts menu, below 1024 px. */
  partMenu: ReactNode;
}

/**
 * The page's top bar: where the lesson sits (course › section, a link back
 * to the curriculum), its title (edited in place), its status, Preview as
 * learner and Save lesson.
 */
export function LessonEditTopBar({
  courseTitle,
  sectionTitle,
  curriculumHref,
  confirmLeave,
  title,
  savedTitle,
  canEditTitle,
  onTitleChange,
  titleUnsaved,
  isPublished,
  isPreview,
  previewHref,
  dirty,
  isSaving,
  onSave,
  partMenu,
}: LessonEditTopBarProps) {
  const [editingTitle, setEditingTitle] = useState(false);

  return (
    <header className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-(--border) bg-(--surface) px-4 py-2.5">
      {partMenu}
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
        <Link
          to={curriculumHref}
          title="Back to the curriculum"
          onClick={(event) => {
            if (!confirmLeave()) event.preventDefault();
          }}
          className="flex min-w-0 max-w-[40%] items-center gap-1.5 text-[0.82rem] font-medium text-(--muted) no-underline transition-colors motion-reduce:transition-none hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)"
        >
          <span className="truncate">{courseTitle}</span>
          <CaretRight size={11} className="shrink-0 opacity-60" />
          <span className="truncate">{sectionTitle}</span>
        </Link>
        <CaretRight size={11} className="shrink-0 text-(--muted) opacity-60" />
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
            className="h-8 min-w-48 flex-1 rounded-lg border-2 border-(--accent) bg-(--canvas) px-2.5 text-[0.95rem] font-bold text-(--text) outline-none"
          />
        ) : (
          <h1 className="m-0 flex min-w-0 items-center gap-1.5 text-[0.95rem] font-bold text-(--text)">
            <span className="truncate">{title || "Untitled lesson"}</span>
            <UnsavedDot show={titleUnsaved} />
            {canEditTitle ? (
              <button
                type="button"
                aria-label="Edit lesson title"
                onClick={() => setEditingTitle(true)}
                className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg text-(--muted) transition-colors motion-reduce:transition-none hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--accent)"
              >
                <PencilSimple size={14} weight="bold" />
              </button>
            ) : null}
          </h1>
        )}
        <span
          className={`${PILL} ${
            isPublished
              ? "bg-[color-mix(in_srgb,var(--accent)_12%,transparent)] text-(--accent-ink,var(--accent))"
              : "bg-[color-mix(in_srgb,var(--warning,#f59e0b)_14%,transparent)] text-[color-mix(in_srgb,var(--warning,#f59e0b)_55%,var(--text))]"
          }`}
        >
          {isPublished ? "Published" : "Draft"}
        </span>
        {isPreview ? (
          <span
            className={`${PILL} bg-(--surface-strong) text-(--text-secondary)`}
          >
            Free preview
          </span>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {previewHref ? (
          <a
            href={previewHref}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-(--surface-strong) px-3 text-sm font-semibold text-(--text-secondary) no-underline transition-colors motion-reduce:transition-none hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)"
          >
            <ArrowSquareOut size={15} weight="bold" aria-hidden="true" />
            Preview as learner
          </a>
        ) : null}
        <Button
          className="h-9 px-3.5"
          disabled={!dirty || isSaving}
          onClick={onSave}
        >
          {isSaving ? <LoadingSpinnerIcon size={15} /> : null}
          {isSaving ? "Saving…" : "Save lesson"}
        </Button>
      </div>
    </header>
  );
}
