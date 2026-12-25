import { ArrowLeftIcon as ArrowLeft } from "@phosphor-icons/react/ArrowLeft";
import { ArrowRightIcon as ArrowRight } from "@phosphor-icons/react/ArrowRight";
import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { Button } from "../../components/Button";
import type { IncompleteQuestion } from "../quizDraft";
import { QUIZ_PRIMARY_ACTION } from "./QuizStage";

interface QuizAttemptFooterProps {
  currentIndex: number;
  total: number;
  answeredCount: number;
  /** The first question that would score 0, and why; null when none. */
  firstIncomplete: IncompleteQuestion | null;
  /** A retry: the next question still holding its wrong answer, or null. */
  nextToFix: number | null;
  locked: boolean;
  submitting: boolean;
  onGoTo: (index: number) => void;
  onSubmit: () => void;
}

/**
 * Moving through the quiz and handing it in.
 *
 * The buttons carry their names. They were two unlabelled arrow squares with
 * a percentage between them, and on the last question a greyed-out Submit
 * that did not say what it was waiting for; the middle of the row now says
 * how many questions are answered and, when some are not, says why the first
 * of them is not ready and takes the learner to it. Submit stays clickable:
 * the dialog it opens warns about what is missing.
 */
export function QuizAttemptFooter({
  currentIndex,
  total,
  answeredCount,
  firstIncomplete,
  nextToFix,
  locked,
  submitting,
  onGoTo,
  onSubmit,
}: QuizAttemptFooterProps) {
  const isFirst = currentIndex === 0;
  const isLast = currentIndex === total - 1;
  // On the last question the hint says why the first incomplete question is
  // not ready: a button to it when it is elsewhere, plain text when it is
  // the question on screen.
  const showIncomplete = isLast && !locked && firstIncomplete !== null;
  const pointToIncomplete =
    showIncomplete && firstIncomplete.index !== currentIndex;

  return (
    <footer className="flex items-center gap-2 sm:gap-3">
      <button
        type="button"
        disabled={isFirst}
        onClick={() => onGoTo(currentIndex - 1)}
        aria-label="Previous question"
        className="inline-flex h-11 shrink-0 cursor-pointer items-center gap-2 rounded-xl px-3 text-sm! font-semibold! text-(--text-secondary) transition-colors hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) disabled:pointer-events-none disabled:opacity-35 sm:px-4"
      >
        <ArrowLeft size={16} weight="bold" aria-hidden="true" />
        <span className="max-[419px]:sr-only">Previous</span>
      </button>

      <div className="min-w-0 flex-1 text-center text-[0.8125rem] text-(--muted)">
        {pointToIncomplete ? (
          <button
            type="button"
            onClick={() => onGoTo(firstIncomplete.index)}
            className="max-w-full cursor-pointer truncate rounded-md px-1.5 py-1 text-[0.8125rem]! font-semibold! text-(--accent-ink,var(--accent)) underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)"
          >
            {firstIncomplete.reason}
          </button>
        ) : showIncomplete ? (
          <p className="truncate font-semibold text-(--text-secondary)">
            {firstIncomplete.reason}
          </p>
        ) : nextToFix !== null ? (
          <button
            type="button"
            onClick={() => onGoTo(nextToFix)}
            className="max-w-full cursor-pointer truncate rounded-md px-1.5 py-1 text-[0.8125rem]! font-semibold! text-(--accent-ink,var(--accent)) underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)"
          >
            Go to question {nextToFix + 1}
          </button>
        ) : (
          <p className="truncate tabular-nums">
            <span className="font-semibold text-(--text-secondary)">
              {answeredCount}
            </span>{" "}
            of {total} answered
          </p>
        )}
      </div>

      {isLast ? (
        <Button
          disabled={submitting || locked}
          onClick={onSubmit}
          className={`${QUIZ_PRIMARY_ACTION} min-w-28`}
        >
          {submitting ? "Submitting…" : "Submit"}
          <CheckCircle size={17} weight="bold" aria-hidden="true" />
        </Button>
      ) : (
        <Button
          disabled={locked}
          onClick={() => onGoTo(currentIndex + 1)}
          className={`${QUIZ_PRIMARY_ACTION} min-w-28`}
        >
          Next
          <ArrowRight size={16} weight="bold" aria-hidden="true" />
        </Button>
      )}
    </footer>
  );
}
