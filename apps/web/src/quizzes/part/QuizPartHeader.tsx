import type { ReactNode } from "react";
import { EyeIcon as Eye } from "@phosphor-icons/react/Eye";
import { buttonClassName } from "../../components/Button";
import { IconTile } from "../../components/lesson-editor/IconTile";
import { PART_ICONS } from "../../components/lesson-editor/partIdentity";
import { StatusWord } from "../../components/lesson-editor/chips";

const count = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

/** "Preview": a helper action beside Publish when shown in the header. */
const PREVIEW_LINK = buttonClassName({
  variant: "helper",
  elevation: "flat",
  className: "h-9! gap-1.5! px-3.5! text-[0.8125rem]!",
});

/**
 * The top of a quiz in the part look: its title (edited in place), its
 * counts and "Quiz details" toggle, and — when the right-hand settings
 * column is closed or absent — its status, Preview and primary action.
 */
export function QuizPartHeader({
  title,
  titleEditPath,
  titlePlaceholder,
  titleEditable,
  onTitleChange,
  onTitleBlur,
  onTitleEscape,
  published,
  draftLabel = "Draft",
  questionCount,
  points,
  unpublishedChanges,
  saveStatus,
  previewHref,
  detailsToggle,
  showPublishControls = true,
  secondaryAction,
  primaryAction,
}: {
  title: string;
  titleEditPath?: string;
  titlePlaceholder: string;
  titleEditable: boolean;
  onTitleChange: (title: string) => void;
  onTitleBlur: () => void;
  /** Escape in the title: puts the saved name back. */
  onTitleEscape?: () => void;
  published: boolean;
  /** What a draft is called: "Draft" until it is attached to a lesson. */
  draftLabel?: string;
  questionCount: number;
  points: number;
  unpublishedChanges: boolean;
  /** How the last save of the title and details went. */
  saveStatus?: ReactNode;
  /** The quiz as learners open it; left out when null. */
  previewHref: string | null;
  /** Toggle at the top of the sheet for Description & Instructions. */
  detailsToggle?: ReactNode;
  /** True when the right column is closed/absent, so status & Publish live here. */
  showPublishControls?: boolean;
  secondaryAction?: ReactNode;
  primaryAction: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start gap-3 px-5 pt-4.5 pb-3.5 xl:flex-nowrap xl:px-7">
      <IconTile colour="yellow" icon={PART_ICONS.quiz} size="lg" />
      <div className="min-w-0 flex-1">
        <input
          value={title}
          data-edit-path={titleEditPath}
          aria-label="Quiz title"
          placeholder={titlePlaceholder}
          readOnly={!titleEditable}
          spellCheck={false}
          onChange={(event) => onTitleChange(event.target.value)}
          onBlur={onTitleBlur}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              event.currentTarget.blur();
            }
            if (event.key === "Escape") onTitleEscape?.();
          }}
          className="-mx-2 -mt-0.5 block w-[calc(100%+1rem)] max-w-180 truncate rounded-lg border-0 bg-transparent px-2 py-0.5 text-[1.1875rem] leading-snug font-bold text-(--text) outline-none placeholder:text-(--muted) read-only:cursor-default enabled:hover:bg-(--track) focus-visible:bg-(--track) focus-visible:outline-2 focus-visible:outline-(--accent)"
        />
        <div className="mt-1 flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[0.8125rem] text-(--le-text-4)">
          {showPublishControls ? (
            published ? (
              <StatusWord tone="live">Published</StatusWord>
            ) : (
              <StatusWord tone="draft">{draftLabel}</StatusWord>
            )
          ) : null}
          <span>{count(questionCount, "question", "questions")}</span>
          <span>{count(points, "point", "points")}</span>
          {showPublishControls && unpublishedChanges ? (
            <StatusWord tone="changes">Unpublished changes</StatusWord>
          ) : null}
          {saveStatus}
        </div>
      </div>
      <div className="flex max-w-full shrink-0 flex-wrap items-center gap-2 pt-0.5">
        {detailsToggle}
        {showPublishControls ? (
          <>
            {previewHref ? (
              <a
                href={previewHref}
                target="_blank"
                rel="noreferrer"
                className={PREVIEW_LINK}
              >
                <Eye size={15} weight="bold" aria-hidden="true" />
                Preview
              </a>
            ) : null}
            {secondaryAction}
            {primaryAction}
          </>
        ) : null}
      </div>
    </div>
  );
}
