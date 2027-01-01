import { motion } from "motion/react";
import { QUIZ_GUTTER } from "./QuizStage";

/**
 * What a question shows on the rail. On a retry, "to_fix" is a question that
 * was wrong last time and still holds last time's answer; "fixed" is one
 * the learner has since changed.
 */
export type QuizRailState = "open" | "answered" | "to_fix" | "fixed";

interface QuizProgressRailProps {
  /** One entry per question, in order. */
  states: readonly QuizRailState[];
  /** Questions that really hold an answer: a "to_fix" one may still be blank. */
  answeredCount: number;
  currentIndex: number;
  onSelect: (index: number) => void;
  disabled?: boolean;
}

const STATE_LABEL: Record<QuizRailState, string> = {
  open: "not answered",
  answered: "answered",
  to_fix: "to fix",
  fixed: "fixed",
};

/** Past this many questions a segment is too thin to read or to press. */
const MAX_SEGMENTS = 40;

/**
 * Where the learner is in the quiz, and what is still open.
 *
 * One segment per question, across the full width of the stage like the
 * video's timeline. A filled segment is an answered question, the taller one
 * is the question on screen, and pressing a segment goes to that question.
 *
 * It replaces a bar that showed the current question's position as a
 * percentage — "100%" on the last question whether or not anything had been
 * answered — in a three-colour gradient that belonged to no palette.
 */
export function QuizProgressRail({
  states,
  answeredCount,
  currentIndex,
  onSelect,
  disabled = false,
}: QuizProgressRailProps) {
  const total = states.length;
  const toFixCount = states.filter((state) => state === "to_fix").length;
  const summary = `Question ${currentIndex + 1} of ${total}, ${answeredCount} answered${toFixCount > 0 ? `, ${toFixCount} to look at again` : ""}`;

  if (total > MAX_SEGMENTS) {
    return (
      <div
        role="progressbar"
        aria-label={summary}
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={answeredCount}
        className={`${QUIZ_GUTTER} py-2`}
      >
        <div className="h-1 overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--text)_12%,transparent)]">
          <div
            className="h-full rounded-full bg-(--accent) transition-[width] duration-300 ease-out motion-reduce:transition-none"
            style={{ width: `${(answeredCount / total) * 100}%` }}
          />
        </div>
      </div>
    );
  }

  return (
    <nav aria-label="Questions" className={QUIZ_GUTTER}>
      <p className="sr-only" aria-live="polite">
        {summary}
      </p>
      <ol className={`flex ${total > 20 ? "gap-0.5" : "gap-1"}`}>
        {states.map((state, index) => {
          const isCurrent = index === currentIndex;
          const isToFix = state === "to_fix";
          const isFilled = state !== "open";
          const label = STATE_LABEL[state];
          return (
            <li key={index} className="min-w-0 flex-1">
              <button
                type="button"
                disabled={disabled}
                onClick={() => onSelect(index)}
                aria-current={isCurrent ? "step" : undefined}
                aria-label={`Question ${index + 1}, ${label}`}
                title={`Question ${index + 1} · ${label.charAt(0).toUpperCase()}${label.slice(1)}`}
                // The bar is 4px; the button around it is 20px so it can be
                // pressed with a finger.
                className="group relative flex h-5 w-full cursor-pointer items-center rounded-sm focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--accent) disabled:cursor-default"
              >
                <span
                  className={`block w-full rounded-full transition-[height,background-color] duration-200 ease-out motion-reduce:transition-none ${
                    isCurrent ? "h-1.5" : "h-1 group-hover:h-1.5"
                  } ${
                    isToFix
                      ? "bg-(--quiz-negative)"
                      : isFilled
                        ? "bg-(--accent)"
                        : isCurrent
                          ? "bg-[color-mix(in_srgb,var(--text)_46%,transparent)]"
                          : "bg-[color-mix(in_srgb,var(--text)_13%,transparent)]"
                  } ${isFilled && !isToFix && !isCurrent ? "opacity-70" : ""}`}
                />
                {/* One marker under the question on screen, which slides
                    to the next one as the learner moves. */}
                {isCurrent ? (
                  <motion.span
                    layoutId="quiz-rail-current"
                    aria-hidden="true"
                    className={`absolute inset-x-0 bottom-0 mx-auto h-0.75 w-full max-w-3 rounded-full ${isToFix ? "bg-(--quiz-negative)" : "bg-(--accent-ink,var(--accent))"}`}
                  />
                ) : null}
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
