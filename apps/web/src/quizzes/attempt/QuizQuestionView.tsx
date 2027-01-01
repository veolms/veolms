import type { Ref } from "react";
import { motion } from "motion/react";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { XIcon as X } from "@phosphor-icons/react/X";
import {
  isSameQuizAnswer,
  LEGACY_ANSWER_LIMITS,
  type LearnerQuizAttempt,
  type QuizResponseValue,
} from "@veolms/contracts";
import { CategoryChip } from "../QuestionCategory";
import { QuizFormattedText } from "./QuizFormattedText";
import { QUIZ_EYEBROW } from "./QuizStage";
import { QuizWrittenAnswer } from "./QuizWrittenAnswer";

type QuizQuestion = LearnerQuizAttempt["questions"][number];

interface QuizQuestionViewProps {
  question: QuizQuestion;
  index: number;
  total: number;
  selectedOptionIds: readonly string[];
  textResponse: string;
  disabled?: boolean;
  /** AI scores written answers: the minimum length is only a guide. */
  aiScoresWritten?: boolean;
  onToggleOption: (optionId: string) => void;
  onTextChange: (value: string) => void;
  /** The heading, for the panel to move the focus to (QuizAttemptPanel). */
  headingRef?: Ref<HTMLHeadingElement>;
  /**
   * Marks the options a learner picked as right or wrong after a check
   * (a lesson note's quiz). Unset, the question is drawn as in an attempt.
   */
  verdict?: { optionIds: readonly string[]; correct: boolean } | null;
  /**
   * Leaves out what only a graded attempt has: the points and the
   * keyboard shortcuts. For a practice question in a lesson note.
   */
  practice?: boolean;
  /** A retry: this question did not earn full marks last time. */
  wrongLastTime?: boolean;
  /** A retry: what the learner answered last time, when it is known. */
  lastAnswer?: QuizResponseValue;
}

const ANSWER_HINT: Record<QuizQuestion["questionType"], string> = {
  single_choice: "Choose one answer",
  multiple_choice: "Select all that apply",
  true_false: "True or false",
  short_answer: "Write your answer",
};

/** Options past the ninth have no key of their own. */
const MAX_KEYED_OPTIONS = 9;

/** How to answer a choice question from the keyboard (see QuizAttemptKeys). */
function keyboardHint(optionCount: number) {
  const keyed = Math.min(optionCount, MAX_KEYED_OPTIONS);
  const lastLetter = String.fromCharCode(64 + keyed);
  return `Press 1–${keyed} or A–${lastLetter} to choose · Enter for next · ← → to move`;
}

export function QuizQuestionView({
  question,
  index,
  total,
  selectedOptionIds,
  textResponse,
  disabled = false,
  aiScoresWritten = false,
  onToggleOption,
  onTextChange,
  headingRef,
  verdict,
  practice = false,
  wrongLastTime = false,
  lastAnswer,
}: QuizQuestionViewProps) {
  const isMultiple = question.questionType === "multiple_choice";
  const promptId = `quiz-question-${question.id}`;
  const lastOptionIds = lastAnswer?.selectedOptionIds ?? [];

  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        {/* The heading of the question. The question text below can hold
            paragraphs, lists and code, which a heading cannot. */}
        {/* Focused from code only (tabIndex -1), never by Tab. */}
        <h2
          ref={headingRef}
          tabIndex={-1}
          className={`${QUIZ_EYEBROW} outline-none`}
        >
          Question {index + 1}
          <span className="font-semibold opacity-70"> of {total}</span>
        </h2>
        <div className="flex shrink-0 items-center gap-2">
          <CategoryChip category={question.category} />
          {practice ? null : (
            <p className="text-xs font-medium text-(--muted) tabular-nums">
              {question.points} point{question.points === 1 ? "" : "s"}
            </p>
          )}
        </div>
      </div>

      {wrongLastTime ? (
        <p className="mt-2.5 flex items-center gap-2 text-[0.8125rem] font-semibold text-(--quiz-negative)">
          <span aria-hidden="true" className="size-2 rounded-full bg-current" />
          Wrong last time
        </p>
      ) : null}

      {/* The question is what the learner came for, so it carries the
          largest type on the stage; it was the same size as its options.
          It is drawn with the formatting the author gave it. */}
      <div id={promptId} className="mt-2.5 sm:mt-3">
        <QuizFormattedText
          text={question.prompt}
          label="Question"
          className="text-[1.125rem]! leading-[1.45]! font-semibold tracking-[-0.011em] text-(--text)! sm:text-xl! lg:text-[1.375rem]! [&_strong]:font-extrabold"
        />
      </div>
      <p className="mt-1.5 text-[0.8125rem] text-(--muted)">
        {ANSWER_HINT[question.questionType] ?? ANSWER_HINT.single_choice}
      </p>

      {question.questionType === "short_answer" ? (
        <QuizWrittenAnswer
          questionId={question.id}
          labelledBy={promptId}
          value={textResponse}
          answerLimits={question.answerLimits ?? LEGACY_ANSWER_LIMITS}
          minIsGuide={aiScoresWritten}
          disabled={disabled}
          onChange={onTextChange}
          answerOrigin={
            lastAnswer
              ? isSameQuizAnswer(lastAnswer, {
                  selectedOptionIds: [],
                  textResponse,
                })
                ? "last"
                : "new"
              : undefined
          }
        />
      ) : (
        <>
          <fieldset
            disabled={disabled}
            aria-labelledby={promptId}
            // Two answers side by side read as the either-or they are.
            className={`mt-5 grid gap-2.5 sm:mt-6 sm:gap-3 ${question.questionType === "true_false" ? "sm:grid-cols-2" : ""}`}
          >
            {question.options.map((option, optionIndex) => {
              const isSelected = selectedOptionIds.includes(option.id);
              const isLastAnswer = lastOptionIds.includes(option.id);
              // Nothing here says which option is right: only what the
              // learner picked last time, and that the question was wrong.
              const wasWrong = wrongLastTime && isLastAnswer;
              const origin = isLastAnswer
                ? "Your last answer"
                : lastAnswer && isSelected
                  ? "Your new answer"
                  : null;
              const mark =
                verdict && verdict.optionIds.includes(option.id)
                  ? verdict.correct
                    ? "right"
                    : "wrong"
                  : null;
              return (
                <motion.label
                  key={option.id}
                  // A press that gives a little and settles back.
                  whileTap={disabled ? undefined : { scale: 0.98 }}
                  className={`group relative flex min-h-14 cursor-pointer items-center gap-3 ${wasWrong ? "rounded-l-md rounded-r-[14px]" : "rounded-[14px]"} px-3 py-2.5 ring-inset transition-[background-color,box-shadow] duration-150 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-(--accent) has-disabled:cursor-not-allowed has-disabled:opacity-60 sm:gap-3.5 sm:px-3.5 ${
                    mark === "right"
                      ? "bg-[color-mix(in_srgb,var(--quiz-positive)_13%,transparent)] ring-2 ring-(--quiz-positive)"
                      : mark === "wrong"
                        ? "bg-[color-mix(in_srgb,var(--quiz-negative)_13%,transparent)] ring-2 ring-(--quiz-negative)"
                        : wasWrong
                          ? "bg-(--card-surface-raised,var(--surface-strong)) shadow-[inset_4px_0_0_var(--quiz-negative)] ring-1 ring-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:bg-(--card-surface-hover,var(--hover))"
                          : isSelected
                            ? "bg-[color-mix(in_srgb,var(--accent)_13%,var(--card-surface,var(--surface)))] ring-2 ring-(--accent)"
                            : "bg-(--card-surface-raised,var(--surface-strong)) ring-1 ring-[color-mix(in_srgb,var(--text)_7%,transparent)] hover:bg-(--card-surface-hover,var(--hover)) hover:ring-[color-mix(in_srgb,var(--text)_16%,transparent)]"
                  }`}
                >
                  <input
                    type={isMultiple ? "checkbox" : "radio"}
                    name={`question-${question.id}`}
                    checked={isSelected}
                    onChange={() => onToggleOption(option.id)}
                    className="sr-only"
                  />
                  {/* One marker does both jobs: it names the option and shows
                      whether it is chosen. Round for "pick one", square for
                      "pick any", as a radio button and a checkbox are. */}
                  <span
                    aria-hidden="true"
                    className={`grid size-8 shrink-0 place-items-center text-[0.8125rem] font-bold transition-colors duration-150 ${isMultiple ? "rounded-[9px]" : "rounded-full"} ${
                      wasWrong
                        ? "bg-(--quiz-negative) text-(--card-surface,var(--surface))"
                        : isSelected
                          ? "bg-(--accent) text-(--on-accent)"
                          : "bg-[color-mix(in_srgb,var(--text)_9%,transparent)] text-(--text-secondary) group-hover:bg-[color-mix(in_srgb,var(--text)_14%,transparent)] group-hover:text-(--text)"
                    }`}
                  >
                    {String.fromCharCode(65 + optionIndex)}
                  </span>
                  <span className="min-w-0 flex-1 text-[0.9375rem] leading-snug font-medium wrap-break-word text-(--text)">
                    <span>{option.text}</span>
                    {origin ? (
                      <small
                        className={`mt-0.5 block text-[0.78rem] font-semibold ${
                          wasWrong
                            ? "text-(--quiz-negative)"
                            : isLastAnswer
                              ? "text-(--muted)"
                              : "text-(--accent-ink,var(--accent))"
                        }`}
                      >
                        {origin}
                      </small>
                    ) : null}
                  </span>
                  {/* Colour alone does not carry the choice. The tick
                      draws itself in when the option is chosen. */}
                  {mark ? (
                    <span
                      className={`grid shrink-0 place-items-center ${mark === "right" ? "text-(--quiz-positive)" : "text-(--quiz-negative)"}`}
                    >
                      {mark === "right" ? (
                        <Check size={18} weight="bold" aria-hidden="true" />
                      ) : (
                        <X size={18} weight="bold" aria-hidden="true" />
                      )}
                      <span className="sr-only">
                        {mark === "right" ? "Right" : "Wrong"}
                      </span>
                    </span>
                  ) : (
                    <motion.svg
                      viewBox="0 0 24 24"
                      width={18}
                      height={18}
                      aria-hidden="true"
                      className="shrink-0 text-(--accent-ink,var(--accent))"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={2.75}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <motion.path
                        d="M4.5 12.75 9.5 17.5 19.5 7"
                        initial={false}
                        animate={{
                          pathLength: isSelected ? 1 : 0,
                          opacity: isSelected ? 1 : 0,
                        }}
                      />
                    </motion.svg>
                  )}
                </motion.label>
              );
            })}
          </fieldset>
          {question.options.length > 0 && !practice ? (
            // For a keyboard; a touch screen has none to press.
            <p className="mt-3 text-xs text-(--muted) pointer-coarse:hidden">
              {keyboardHint(question.options.length)}
            </p>
          ) : null}
        </>
      )}
    </div>
  );
}
