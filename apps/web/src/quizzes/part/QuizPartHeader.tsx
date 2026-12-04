import type { ReactNode } from "react";
import { EyeIcon as Eye } from "@phosphor-icons/react/Eye";
import { StatusWord } from "../../components/lesson-editor/chips";

const count = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

/** "Preview": a plain secondary action beside the primary one. */
const PREVIEW_LINK =
  "inline-flex h-10 shrink-0 items-center gap-2 rounded-lg bg-(--surface-strong) px-4 text-sm font-semibold text-(--text-secondary) no-underline transition-colors motion-reduce:transition-none hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)";

/**
 * The top of a quiz in the part look: its title (edited in place), its
 * status, how many questions and points it has, "Unpublished changes" while
 * a draft waits, then Preview and the one primary action.
 */
export function QuizPartHeader({
  title,
  titlePlaceholder,
  titleEditable,
  onTitleChange,
  onTitleBlur,
  published,
  questionCount,
  points,
  unpublishedChanges,
  saveStatus,
  previewHref,
  secondaryAction,
  primaryAction,
}: {
  title: string;
  titlePlaceholder: string;
  titleEditable: boolean;
  onTitleChange: (title: string) => void;
  onTitleBlur: () => void;
  published: boolean;
  questionCount: number;
  points: number;
  unpublishedChanges: boolean;
  /** How the last save of the title and details went. */
  saveStatus?: ReactNode;
  /** The quiz as learners open it; left out when null. */
  previewHref: string | null;
  secondaryAction?: ReactNode;
  primaryAction: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start gap-4 px-5 pt-5.5 pb-4.5 xl:flex-nowrap xl:px-7">
      <div className="min-w-0 flex-1">
        <input
          value={title}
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
          }}
          className="-mx-2 -mt-0.5 block w-[calc(100%+1rem)] max-w-180 truncate rounded-lg border-0 bg-transparent px-2 py-0.5 text-[1.375rem] leading-snug font-bold text-(--text) outline-none placeholder:text-(--muted) read-only:cursor-default enabled:hover:bg-(--track) focus-visible:bg-(--track) focus-visible:outline-2 focus-visible:outline-(--accent)"
        />
        <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[0.8125rem] text-(--muted)">
          {published ? (
            <StatusWord tone="live">Published</StatusWord>
          ) : (
            <StatusWord tone="draft">Draft</StatusWord>
          )}
          <span>{count(questionCount, "question", "questions")}</span>
          <span>{count(points, "point", "points")}</span>
          {unpublishedChanges ? (
            <StatusWord tone="changes">Unpublished changes</StatusWord>
          ) : null}
          {saveStatus}
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2 pt-0.5">
        {previewHref ? (
          <a
            href={previewHref}
            target="_blank"
            rel="noreferrer"
            className={PREVIEW_LINK}
          >
            <Eye size={16} weight="bold" aria-hidden="true" />
            Preview
          </a>
        ) : null}
        {secondaryAction}
        {primaryAction}
      </div>
    </div>
  );
}
