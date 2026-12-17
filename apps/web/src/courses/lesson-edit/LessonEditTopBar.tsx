import { useState, type ReactNode } from "react";
import { ArrowSquareOutIcon as ArrowSquareOut } from "@phosphor-icons/react/ArrowSquareOut";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { FloppyDiskIcon as FloppyDisk } from "@phosphor-icons/react/FloppyDisk";
import { PencilSimpleIcon as PencilSimple } from "@phosphor-icons/react/PencilSimple";
import { SlidersIcon as Sliders } from "@phosphor-icons/react/Sliders";
import { buttonClassName } from "../../components/Button";
import { StatusWord } from "../../components/lesson-editor/chips";
import {
  EditorBackLink,
  EditorTopBar,
} from "../../components/lesson-editor/EditorTopBar";
import { LESSON_EDITOR_HAIRLINE } from "../../components/lesson-editor/partIdentity";
import { StateButton } from "../../components/StateButton";
import type { EditorBack } from "../editorReturn";
import { UnsavedDot } from "./LessonEditSideList";

export interface LessonEditTopBarProps {
  /** Where Back goes: the page the editor came from, else Edit course. */
  back: EditorBack;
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
  /** The parts menu, in the row under the bar below 1024 px. */
  partMenu: ReactNode;
  /**
   * On a phone the part's settings button sits in that row (the part's own
   * header is hidden there); none for a part without settings.
   */
  partSettings?: {
    label: string;
    open: boolean;
    panelId?: string;
    onToggle: () => void;
  } | null;
}

export function PublishedWord({ isPublished }: { isPublished: boolean }) {
  return isPublished ? (
    <StatusWord tone="live">Published</StatusWord>
  ) : (
    <StatusWord tone="draft">Draft</StatusWord>
  );
}

/**
 * The page's top bar, laid out as Edit course's: Back on the left, the
 * lesson's title (edited in place) centred, then its status, Preview as
 * learner and Save lesson. Below 1024 px a row under it holds the parts
 * menu (and, on a phone, the status), as on Edit course.
 */
export function LessonEditTopBar({
  back,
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
  partSettings,
}: LessonEditTopBarProps) {
  const [editingTitle, setEditingTitle] = useState(false);

  return (
    <>
      <EditorTopBar
        back={
          <EditorBackLink
            href={back.href}
            label={back.label}
            name={back.name}
            onBack={back.go}
            confirm={confirmLeave}
          />
        }
        heading={
          editingTitle ? (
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
              className="h-8 w-full min-w-0 rounded-lg border-2 border-(--accent) bg-(--canvas) px-2.5 text-center text-base font-bold text-(--text) outline-none sm:w-[min(36rem,42vw)]"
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
                  className="inline-grid h-8 w-8 shrink-0 cursor-pointer place-items-center rounded-lg text-(--text-secondary) transition-colors motion-reduce:transition-none hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--accent) max-sm:size-11"
                >
                  <PencilSimple size={16} weight="bold" aria-hidden="true" />
                </button>
              ) : null}
            </h1>
          )
        }
        end={
          <>
            {/* On a phone the status sits in the row below. */}
            <span className="flex shrink-0 items-center gap-3 max-sm:hidden">
              <PublishedWord isPublished={isPublished} />
              <span
                aria-hidden="true"
                className="h-4 w-px bg-[color-mix(in_srgb,var(--text)_12%,transparent)]"
              />
            </span>
            {/* Saved state, then Preview, as on Edit course. With nothing
                to save it reads "All saved", still the one button named
                "Save lesson". On a phone it is a 44 px square, icon only (a
                floppy disk, or a tick once saved): easy to tap, and the
                lesson title and its pencil keep their room. */}
            <StateButton
              className="h-8.5 px-3 max-sm:size-11 max-sm:shrink-0 max-sm:px-0"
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
                  className: `h-8.5 px-3 whitespace-nowrap max-sm:size-11 max-sm:shrink-0 max-sm:px-0 ${editingTitle ? "max-sm:hidden" : ""}`,
                })}
              >
                <ArrowSquareOut size={16} weight="bold" aria-hidden="true" />
                <span className="max-md:sr-only">Preview as learner</span>
              </a>
            ) : null}
          </>
        }
      />
      {/* Below 1024 px: the parts menu, as on Edit course. On a phone the
          lesson's status sits inside the menu button and the part's
          settings button beside it. */}
      <div
        className={`lesson-editor-chrome flex shrink-0 items-center gap-3 border-b bg-(--header) px-3 py-2 max-sm:gap-2 max-sm:py-1.5 lg:hidden ${LESSON_EDITOR_HAIRLINE}`}
      >
        {partMenu}
        {partSettings ? (
          <button
            type="button"
            aria-label={partSettings.label}
            title={partSettings.label}
            aria-expanded={partSettings.open}
            aria-controls={partSettings.panelId}
            onClick={partSettings.onToggle}
            className="hidden size-12 shrink-0 cursor-pointer place-items-center rounded-xl bg-(--surface-strong) text-(--text-secondary) transition-colors hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) motion-reduce:transition-none max-sm:grid"
          >
            <Sliders size={20} weight="bold" aria-hidden="true" />
          </button>
        ) : null}
      </div>
    </>
  );
}
