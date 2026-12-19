import { useEffect, useRef } from "react";
import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { WarningCircleIcon as WarningCircle } from "@phosphor-icons/react/WarningCircle";
import { Button } from "../../components/Button";
import type { IncompleteQuestion } from "../quizDraft";
import { QUIZ_PRIMARY_ACTION, QUIZ_SECONDARY_ACTION } from "./QuizStage";

interface QuizSubmitDialogProps {
  answeredCount: number;
  total: number;
  /** The questions that would score 0, in quiz order; empty when none. */
  incomplete: readonly IncompleteQuestion[];
  /** A retry where no answer differs from the last try's. */
  unchangedSinceLastTry: boolean;
  onCancel: () => void;
  /** Hand the quiz in; `allowIncomplete` is "Submit anyway". */
  onConfirm: (allowIncomplete: boolean) => void;
  onGoTo: (index: number) => void;
}

/**
 * Asks before handing the quiz in. With every question ready it only
 * confirms. Otherwise it lists what is missing and why, and offers to go to
 * the first of them or to submit anyway, those questions scoring 0. It
 * used to be unreachable then: Submit stayed greyed out, and a written
 * answer one character short read only as "1 unanswered". An answer that
 * must be changed first (over its maximum, or unsafe) takes "Submit anyway"
 * away until it is fixed.
 */
export function QuizSubmitDialog({
  answeredCount,
  total,
  incomplete,
  unchangedSinceLastTry,
  onCancel,
  onConfirm,
  onGoTo,
}: QuizSubmitDialogProps) {
  const firstIncomplete = incomplete[0];
  // An answer over its maximum or with unsafe content is not saved, so
  // "Submit anyway" would grade an older answer, or none, in its place. While
  // there is one, the learner is sent to it instead.
  const mustChange = incomplete.find((item) => item.mustChange);
  const goToTarget = mustChange ?? firstIncomplete;
  const confirmRef = useRef<HTMLButtonElement>(null);
  // The quiz re-renders every second while a timer runs, handing this a new
  // `onCancel` each time. Read through a ref, the effect below runs once
  // and does not pull focus back to the button on every tick.
  const onCancelRef = useRef(onCancel);
  onCancelRef.current = onCancel;

  useEffect(() => {
    confirmRef.current?.focus();
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCancelRef.current();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, []);

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/60 backdrop-blur-xs p-4 pt-[max(1rem,var(--app-inset-top))] pr-[max(1rem,var(--app-inset-right))] pb-[max(1rem,var(--app-inset-bottom))] pl-[max(1rem,var(--app-inset-left))]"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="submit-quiz-title"
        aria-describedby={`submit-quiz-description${unchangedSinceLastTry ? " submit-quiz-unchanged" : ""}`}
        // Never taller than the screen: a long list of missing answers
        // scrolls inside, and the buttons stay in reach on a phone.
        className="flex max-h-[calc(100dvh-max(1rem,var(--app-inset-top))-max(1rem,var(--app-inset-bottom)))] w-full max-w-md flex-col rounded-[20px] bg-(--card-surface,var(--surface)) p-5 text-(--text) shadow-[var(--surface-frame-edge-shadow),var(--card-floating-shadow)] sm:rounded-3xl sm:p-6"
      >
        <div className="grid size-11 shrink-0 place-items-center rounded-xl bg-[color-mix(in_srgb,var(--accent)_14%,transparent)] text-(--accent-ink,var(--accent))">
          {firstIncomplete ? (
            <WarningCircle size={24} weight="duotone" aria-hidden="true" />
          ) : (
            <CheckCircle size={24} weight="duotone" aria-hidden="true" />
          )}
        </div>
        <h2
          id="submit-quiz-title"
          className="mt-4 shrink-0 text-xl font-bold tracking-tight"
        >
          Submit your answers?
        </h2>
        {firstIncomplete ? (
          <div
            id="submit-quiz-description"
            className="mt-2 flex min-h-0 flex-col"
          >
            {/* Focusable so a keyboard can scroll it when it is long. */}
            <ul
              tabIndex={0}
              aria-label="Questions not ready"
              className="grid min-h-0 gap-1 overflow-y-auto text-sm leading-relaxed text-(--text)"
            >
              {incomplete.map((item) => (
                <li key={item.index} className="flex gap-2">
                  <span aria-hidden="true" className="text-(--muted)">
                    •
                  </span>
                  {item.reason}
                </li>
              ))}
            </ul>
            <p className="mt-2 shrink-0 text-sm leading-relaxed text-(--text-secondary)">
              {mustChange
                ? "An answer needs changing before you can submit."
                : incomplete.length === 1
                  ? "This question scores 0 if you submit now."
                  : "These questions score 0 if you submit now."}
            </p>
          </div>
        ) : (
          <p
            id="submit-quiz-description"
            className="mt-2 text-sm leading-relaxed text-(--text-secondary)"
          >
            You have answered {answeredCount} of {total} question
            {total === 1 ? "" : "s"}. Once submitted, this attempt is graded and
            its answers can no longer be changed.
          </p>
        )}
        {unchangedSinceLastTry ? (
          <p
            id="submit-quiz-unchanged"
            className="mt-3 shrink-0 text-sm leading-relaxed font-semibold text-(--text)"
          >
            You haven&apos;t changed any answer since your last try.
          </p>
        ) : null}
        <div className="mt-6 flex shrink-0 flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
          {goToTarget ? (
            <>
              {mustChange ? (
                <Button
                  motion="static"
                  onClick={onCancel}
                  className={QUIZ_SECONDARY_ACTION}
                >
                  Keep working
                </Button>
              ) : (
                <Button
                  motion="static"
                  onClick={() => onConfirm(true)}
                  className={QUIZ_SECONDARY_ACTION}
                >
                  Submit anyway
                </Button>
              )}
              <Button
                ref={confirmRef}
                onClick={() => onGoTo(goToTarget.index)}
                className={QUIZ_PRIMARY_ACTION}
              >
                Go to question {goToTarget.index + 1}
              </Button>
            </>
          ) : (
            <>
              <Button
                motion="static"
                onClick={onCancel}
                className={QUIZ_SECONDARY_ACTION}
              >
                Keep working
              </Button>
              <Button
                ref={confirmRef}
                onClick={() => onConfirm(false)}
                className={QUIZ_PRIMARY_ACTION}
              >
                Submit quiz
              </Button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
