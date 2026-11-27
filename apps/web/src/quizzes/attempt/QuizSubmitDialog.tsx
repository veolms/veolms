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
 * answer one character short read only as "1 unanswered".
 */
export function QuizSubmitDialog({
  answeredCount,
  total,
  incomplete,
  onCancel,
  onConfirm,
  onGoTo,
}: QuizSubmitDialogProps) {
  const firstIncomplete = incomplete[0];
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
      className="fixed inset-0 z-50 grid place-items-center bg-black/60 backdrop-blur-xs p-4"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="submit-quiz-title"
        aria-describedby="submit-quiz-description"
        className="w-full max-w-md rounded-[20px] bg-(--card-surface,var(--surface)) p-5 text-(--text) shadow-[var(--surface-frame-edge-shadow),var(--card-floating-shadow)] sm:rounded-3xl sm:p-6"
      >
        <div className="grid size-11 place-items-center rounded-xl bg-[color-mix(in_srgb,var(--accent)_14%,transparent)] text-(--accent-ink,var(--accent))">
          {firstIncomplete ? (
            <WarningCircle size={24} weight="duotone" aria-hidden="true" />
          ) : (
            <CheckCircle size={24} weight="duotone" aria-hidden="true" />
          )}
        </div>
        <h2
          id="submit-quiz-title"
          className="mt-4 text-xl font-bold tracking-tight"
        >
          Submit your answers?
        </h2>
        {firstIncomplete ? (
          <div id="submit-quiz-description" className="mt-2">
            <ul className="grid gap-1 text-sm leading-relaxed text-(--text)">
              {incomplete.map((item) => (
                <li key={item.index} className="flex gap-2">
                  <span aria-hidden="true" className="text-(--muted)">
                    •
                  </span>
                  {item.reason}
                </li>
              ))}
            </ul>
            <p className="mt-2 text-sm leading-relaxed text-(--text-secondary)">
              These questions score 0 if you submit now.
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
        <div className="mt-6 flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
          {firstIncomplete ? (
            <>
              <Button
                motion="static"
                onClick={() => onConfirm(true)}
                className={QUIZ_SECONDARY_ACTION}
              >
                Submit anyway
              </Button>
              <Button
                ref={confirmRef}
                onClick={() => onGoTo(firstIncomplete.index)}
                className={QUIZ_PRIMARY_ACTION}
              >
                Go to question {firstIncomplete.index + 1}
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
