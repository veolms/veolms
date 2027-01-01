import { useRef, useState } from "react";
import { motion } from "motion/react";
import { ArrowClockwiseIcon as ArrowClockwise } from "@phosphor-icons/react/ArrowClockwise";
import { ArrowLeftIcon as ArrowLeft } from "@phosphor-icons/react/ArrowLeft";
import { ArrowRightIcon as ArrowRight } from "@phosphor-icons/react/ArrowRight";
import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { ListBulletsIcon as ListBullets } from "@phosphor-icons/react/ListBullets";
import { MinusCircleIcon as MinusCircle } from "@phosphor-icons/react/MinusCircle";
import { XCircleIcon as XCircle } from "@phosphor-icons/react/XCircle";
import {
  QUIZ_QUESTION_CATEGORY_LABELS,
  compareWithLastTry,
  fellShortOfFullMarks,
  percentNeededToPass,
  tryComparisonText,
  type QuizQuestionCategory,
  type QuizResult,
} from "@veolms/contracts";
import { Button } from "../../components/Button";
import { prefersReducedMotion } from "../../components/likeFeedback";
import { LoadingSpinnerIcon } from "../../components/LoadingSpinner";
import {
  CategoryChip,
  QUESTION_CATEGORIES,
  categoryRank,
} from "../QuestionCategory";
import { WRITTEN_BY_AI_NOTE, WRITTEN_GRADE_LABEL } from "../writtenGrade";
import { QuizFormattedText } from "./QuizFormattedText";
import { QuizScoreLine } from "./QuizScoreLine";
import {
  QUIZ_HAIRLINE,
  QUIZ_PRIMARY_ACTION,
  QUIZ_RAISED_SURFACE,
  QUIZ_SECONDARY_ACTION,
  QuizStage,
  QuizStageBar,
  QuizStageBody,
  quizToneText,
} from "./QuizStage";

type ReviewedAnswer = NonNullable<QuizResult["answers"]>[number];

const FILTER_CHIP =
  "inline-flex h-8 cursor-pointer items-center rounded-full bg-(--card-surface-raised,var(--surface-strong)) px-3 text-xs font-semibold text-(--text-secondary) ring-1 ring-[color-mix(in_srgb,var(--text)_9%,transparent)] transition-colors ring-inset hover:bg-(--card-surface-hover,var(--hover)) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) aria-pressed:bg-[color-mix(in_srgb,var(--accent)_13%,var(--card-surface,var(--surface)))] aria-pressed:text-(--text) aria-pressed:ring-(--accent)";

/** One "Your answer" / "Correct answer" / "Feedback" row: the label sits
 *  above its text on a phone, so the text gets the full width, and beside
 *  it from the small breakpoint up. */
const ANSWER_ROW = "grid gap-0.5 sm:flex sm:gap-1.5";

/** Why a question scored 0 without being answered wrong. */
const INCOMPLETE_LABEL = {
  not_answered: "Not answered",
  too_short: "Too short",
} as const;

/**
 * The answers in the order worth going over: the missed ones first, then by
 * category ("core", "important", "optional", then none), then as the quiz
 * asked them. Each keeps its own question number, so sorting (or filtering) never
 * renumbers a question.
 */
export function reviewOrder(
  answers: readonly ReviewedAnswer[],
): { answer: ReviewedAnswer; number: number }[] {
  return answers
    .map((answer, index) => ({ answer, number: index + 1 }))
    .sort(
      (a, b) =>
        Number(a.answer.isCorrect) - Number(b.answer.isCorrect) ||
        categoryRank(a.answer.category) - categoryRank(b.answer.category) ||
        a.number - b.number,
    );
}

interface QuizResultViewProps {
  result: QuizResult;
  quizTitle?: string;
  /** After a retry: how many of the questions wrong last time are now right. */
  fixed?: { fixed: number; of: number } | null;
  maxAttempts?: number;
  lessonBadge?: string;
  onBackToVideo?: () => void;
  onContinueCourse?: () => void;
  onRetry?: () => void;
}

export function QuizResultView({
  result,
  quizTitle,
  fixed = null,
  maxAttempts = 1,
  lessonBadge,
  onBackToVideo,
  onContinueCourse,
  onRetry,
}: QuizResultViewProps) {
  const expired = result.status === "expired";
  // The AI is still scoring the written answers: no score yet.
  const checking = result.beingChecked === true;
  const tone = checking ? "neutral" : result.passed ? "positive" : "negative";
  const triesLeft = Math.max(0, maxAttempts - result.attemptNumber);
  const headline = checking
    ? "Checking your answers"
    : expired
      ? "Time ran out"
      : result.passed
        ? "You passed"
        : `You need ${percentNeededToPass(result.percentage, result.passPercentage)}% more to pass`;
  const answers =
    result.feedbackMode !== "never" && result.answers?.length
      ? result.answers
      : null;
  // Answers below full marks: what a retry marks "Wrong last time".
  const wrongCount =
    answers?.filter((answer) =>
      fellShortOfFullMarks(answer.pointsAwarded, answer.pointsPossible),
    ).length ?? 0;
  const lede = checking
    ? "Your written answers are being scored. This page updates by itself in a few seconds."
    : expired
      ? "The time limit was reached before you submitted."
      : fixed
        ? `You fixed ${fixed.fixed} of the ${fixed.of} question${fixed.of === 1 ? "" : "s"}.${!result.passed && onRetry ? " Your answers stay filled in." : ""}`
        : !result.passed && onRetry
          ? `Your answers stay filled in.${wrongCount >= 1 ? ` On your next try you only fix the ${wrongCount} that ${wrongCount === 1 ? "was" : "were"} wrong.` : ""}`
          : result.passed
            ? "Nicely done. This lesson's quiz is complete."
            : "You have used every attempt for this quiz.";
  // An expired try has no score, so there is nothing to compare.
  const comparison =
    result.previousAttempt && !expired
      ? compareWithLastTry(result, result.previousAttempt)
      : null;
  const reviewHeadingRef = useRef<HTMLHeadingElement>(null);
  // The green dot pings once, after the score line has settled.
  const [lineSettled, setLineSettled] = useState(false);
  const [pinged, setPinged] = useState(false);
  const [categoryFilter, setCategoryFilter] =
    useState<QuizQuestionCategory | null>(null);
  const reviewRows = answers ? reviewOrder(answers) : [];
  // One chip per category this quiz has, in their review order.
  const presentCategories = QUESTION_CATEGORIES.filter((category) =>
    reviewRows.some(({ answer }) => answer.category === category),
  );
  const activeFilter =
    categoryFilter && presentCategories.includes(categoryFilter)
      ? categoryFilter
      : null;
  const shownRows = reviewRows.filter(
    ({ answer }) => !activeFilter || answer.category === activeFilter,
  );
  const actionsShown =
    !checking &&
    (onRetry ||
      onBackToVideo ||
      onContinueCourse ||
      (result.passed && answers));
  const scoredByAi = Boolean(
    answers?.some((answer) => answer.writtenGrade?.source === "ai") ||
    (checking &&
      answers?.some((answer) => typeof answer.textResponse === "string")),
  );

  return (
    <QuizStage label="Quiz result">
      <QuizStageBar onBackToVideo={onBackToVideo} context={lessonBadge} />
      <QuizStageBody className="pt-4 pb-6 sm:pt-7 sm:pb-9">
        <div className="mt-2 flex items-center justify-between gap-3 sm:mt-0">
          <div className="min-w-0">
            <p className="truncate text-[1.0625rem] leading-tight font-bold text-(--text)">
              {quizTitle ?? "Quiz"}
            </p>
            <p className="mt-1 flex flex-wrap items-center gap-x-3.5 gap-y-0.5 text-[0.84375rem] text-(--muted)">
              <span>
                Try {result.attemptNumber}
                {maxAttempts > 1 ? ` of ${maxAttempts}` : ""}
              </span>
              {checking ? null : (
                <span
                  className={`inline-flex items-center gap-1.5 font-semibold ${quizToneText(tone)}`}
                >
                  <span
                    aria-hidden="true"
                    className="relative size-2 rounded-full bg-current"
                  >
                    {result.passed &&
                    !expired &&
                    lineSettled &&
                    !pinged &&
                    !prefersReducedMotion() ? (
                      <motion.span
                        className="absolute inset-0 rounded-full bg-current"
                        initial={{ scale: 1, opacity: 0.6 }}
                        animate={{ scale: 3.2, opacity: 0 }}
                        onAnimationComplete={() => setPinged(true)}
                      />
                    ) : null}
                  </span>
                  {expired
                    ? "Time ran out"
                    : result.passed
                      ? "Passed"
                      : "Not passed"}
                </span>
              )}
            </p>
          </div>
          {checking ? (
            <span className="inline-flex text-(--muted)" aria-hidden>
              <LoadingSpinnerIcon size={18} />
            </span>
          ) : null}
        </div>
        <div className={`mt-5 border-t pt-5 ${QUIZ_HAIRLINE}`}>
          <h1
            className={`text-[1.625rem] leading-tight font-extrabold tracking-tight text-balance sm:text-3xl ${quizToneText(tone)}`}
          >
            {headline}
          </h1>
          <p className="mt-1.5 max-w-[54ch] text-[0.9375rem] leading-relaxed text-(--text-secondary)">
            {lede}
          </p>
          {checking ? null : (
            <QuizScoreLine
              percentage={result.percentage}
              score={result.score}
              maxScore={result.maxScore}
              passPercentage={result.passPercentage}
              previousPercentage={
                comparison?.direction === "more"
                  ? result.previousAttempt!.scorePercentage
                  : null
              }
              comparison={comparison ? tryComparisonText(comparison) : null}
              onSettled={() => setLineSettled(true)}
            />
          )}
        </div>

        {actionsShown ? (
          <div className="mt-5 flex flex-col gap-2.5 sm:flex-row">
            {!result.passed && onRetry ? (
              <Button onClick={onRetry} className={QUIZ_PRIMARY_ACTION}>
                <ArrowClockwise size={18} weight="bold" aria-hidden="true" />
                Try again
              </Button>
            ) : null}
            {result.passed && onContinueCourse ? (
              <Button
                onClick={onContinueCourse}
                className={QUIZ_PRIMARY_ACTION}
              >
                Next lesson
                <ArrowRight size={18} weight="bold" aria-hidden="true" />
              </Button>
            ) : null}
            {/* No try left and not passed: the learner still has a way on. */}
            {!result.passed && !onRetry && onContinueCourse ? (
              <Button
                onClick={onContinueCourse}
                className={QUIZ_PRIMARY_ACTION}
              >
                Continue course
                <ArrowRight size={18} weight="bold" aria-hidden="true" />
              </Button>
            ) : null}
            {!result.passed && onBackToVideo ? (
              <Button
                motion="static"
                onClick={onBackToVideo}
                className={QUIZ_SECONDARY_ACTION}
              >
                <ArrowLeft size={18} weight="bold" aria-hidden="true" />
                Back to lesson
              </Button>
            ) : null}
            {result.passed && answers ? (
              <Button
                motion="static"
                onClick={() =>
                  reviewHeadingRef.current?.scrollIntoView({
                    behavior: prefersReducedMotion() ? "auto" : "smooth",
                    block: "start",
                  })
                }
                className={QUIZ_SECONDARY_ACTION}
              >
                <ListBullets size={18} weight="bold" aria-hidden="true" />
                See your answers
              </Button>
            ) : null}
            {result.passed && onRetry ? (
              <Button
                motion="static"
                onClick={onRetry}
                className={QUIZ_SECONDARY_ACTION}
              >
                <ArrowClockwise size={18} weight="bold" aria-hidden="true" />
                Try again
              </Button>
            ) : null}
          </div>
        ) : null}
        {triesLeft >= 1 && !checking ? (
          <p className="mt-3.5 text-[0.8125rem] leading-relaxed text-(--muted)">
            {triesLeft === 1 ? "1 try left." : `${triesLeft} tries left.`}
          </p>
        ) : null}

        {answers ? (
          <div
            className={`mt-7 border-t pt-6 sm:mt-9 sm:pt-7 ${QUIZ_HAIRLINE}`}
          >
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
              <h2
                ref={reviewHeadingRef}
                className="scroll-mt-4 text-base font-bold text-(--text)"
              >
                Answer review
              </h2>
              {/* The filter is only offered when there is something to
                  narrow the list to. */}
              <div className="flex flex-wrap items-center gap-1.5">
                {presentCategories.length > 0 ? (
                  <div
                    role="group"
                    aria-label="Show answers by category"
                    className="flex flex-wrap gap-1.5"
                  >
                    {[null, ...presentCategories].map((category) => (
                      <button
                        key={category ?? "all"}
                        type="button"
                        aria-pressed={activeFilter === category}
                        onClick={() => setCategoryFilter(category)}
                        className={FILTER_CHIP}
                      >
                        {category
                          ? QUIZ_QUESTION_CATEGORY_LABELS[category]
                          : "All"}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            </div>
            {/* Always there, and only its words change, so a screen reader
                announces it. The filters above stay, to widen the list. */}
            {scoredByAi ? (
              <p className="mt-2 text-xs text-(--muted)">
                {WRITTEN_BY_AI_NOTE}
              </p>
            ) : null}
            <p
              role="status"
              className="mt-3.5 text-sm text-(--text-secondary) empty:sr-only"
            >
              {shownRows.length === 0 && reviewRows.length > 0
                ? "No answers match these filters."
                : ""}
            </p>
            <ol className="grid gap-2.5 not-empty:mt-3.5 sm:gap-3">
              {shownRows.map(({ answer, number }) => {
                const answerTone = answer.isCorrect ? "positive" : "negative";
                // Blank or too short: said in words, in a quiet colour, so it
                // does not read as a wrong answer. A written answer the AI
                // is still scoring is said the same quiet way.
                const awaiting =
                  checking &&
                  typeof answer.textResponse === "string" &&
                  !answer.writtenGrade &&
                  !answer.incompleteReason;
                const incompleteLabel = answer.incompleteReason
                  ? INCOMPLETE_LABEL[answer.incompleteReason]
                  : awaiting
                    ? "Being checked"
                    : null;
                const gradeLabel = answer.writtenGrade
                  ? WRITTEN_GRADE_LABEL[answer.writtenGrade.label]
                  : null;
                const given =
                  answer.textResponse !== undefined &&
                  answer.textResponse !== null
                    ? answer.textResponse || "No answer"
                    : answer.selectedOptionTexts?.join(", ") || "No answer";
                return (
                  <li
                    key={answer.questionId}
                    className={`flex gap-3 rounded-[14px] p-3.5 sm:gap-3.5 sm:p-4 ${QUIZ_RAISED_SURFACE}`}
                  >
                    <span
                      className={`mt-0.5 shrink-0 ${incompleteLabel ? "text-(--muted)" : quizToneText(answerTone)}`}
                    >
                      {incompleteLabel ? (
                        <MinusCircle size={20} weight="fill" aria-hidden />
                      ) : answer.isCorrect ? (
                        <CheckCircle size={20} weight="fill" aria-hidden />
                      ) : (
                        <XCircle size={20} weight="fill" aria-hidden />
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      {/* On a phone the score goes under the question, so the
                          question keeps the full width of the card. */}
                      <div className="flex flex-col gap-1.5 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
                        <div className="flex min-w-0 gap-1.5 text-[0.9375rem] leading-snug font-semibold text-(--text)">
                          <span className="shrink-0 text-(--muted)">
                            {number}.
                          </span>
                          <QuizFormattedText
                            text={answer.prompt}
                            label={`Question ${number}`}
                            className="min-w-0 text-[0.9375rem]! leading-snug! text-(--text)! [&_strong]:font-extrabold"
                          />
                        </div>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 sm:shrink-0 sm:flex-col sm:flex-nowrap sm:items-end sm:gap-1">
                          <p
                            className={`text-xs font-bold tabular-nums ${incompleteLabel ? "text-(--muted)" : quizToneText(answerTone)}`}
                          >
                            {awaiting ? (
                              incompleteLabel
                            ) : (
                              <>
                                {incompleteLabel ? (
                                  <>{incompleteLabel} · </>
                                ) : gradeLabel ? (
                                  <>{gradeLabel} · </>
                                ) : (
                                  <span className="sr-only">
                                    {answer.isCorrect ? "Correct" : "Incorrect"}
                                    ,{" "}
                                  </span>
                                )}
                                {/* Out of the total, so full marks never
                                    read as a point lost: "4 / 4 pts". */}
                                {answer.pointsAwarded}
                                {answer.pointsPossible !== undefined
                                  ? ` / ${answer.pointsPossible}`
                                  : ""}{" "}
                                pt
                                {(answer.pointsPossible ??
                                  answer.pointsAwarded) === 1
                                  ? ""
                                  : "s"}
                              </>
                            )}
                          </p>
                          <CategoryChip category={answer.category} />
                        </div>
                      </div>
                      <dl className="mt-2 grid gap-1 text-[0.8125rem] leading-relaxed">
                        <div className={ANSWER_ROW}>
                          <dt className="shrink-0 font-semibold text-(--muted)">
                            Your answer
                          </dt>
                          {/* A written answer keeps its line breaks. */}
                          <dd className="min-w-0 wrap-break-word whitespace-pre-wrap text-(--text-secondary)">
                            {given}
                          </dd>
                        </div>
                        {/* The server sends no correct answers while they
                            are withheld (until the last attempt or the due
                            date). */}
                        {!answer.isCorrect &&
                        answer.correctOptionTexts?.length ? (
                          <div className={ANSWER_ROW}>
                            <dt className="shrink-0 font-semibold text-(--muted)">
                              Correct answer
                            </dt>
                            <dd className="min-w-0 wrap-break-word text-(--text-secondary)">
                              {answer.correctOptionTexts.join(" or ")}
                            </dd>
                          </div>
                        ) : null}
                        {answer.writtenGrade?.feedback ? (
                          <div className={ANSWER_ROW}>
                            <dt className="shrink-0 font-semibold text-(--muted)">
                              Feedback
                            </dt>
                            <dd className="min-w-0 wrap-break-word text-(--text-secondary)">
                              {answer.writtenGrade.feedback}
                            </dd>
                          </div>
                        ) : null}
                      </dl>
                      {answer.explanation ? (
                        <div
                          className={`mt-2.5 border-l-2 pl-3 ${QUIZ_HAIRLINE}`}
                        >
                          <QuizFormattedText
                            text={answer.explanation}
                            label="Explanation"
                            className="text-[0.8125rem]! leading-relaxed! font-normal"
                          />
                        </div>
                      ) : null}
                      {answer.pickedOptionFeedback?.length ? (
                        <div
                          className={`mt-2.5 border-l-2 pl-3 ${QUIZ_HAIRLINE}`}
                        >
                          {answer.pickedOptionFeedback.map((reason) => (
                            <QuizFormattedText
                              key={reason.optionId}
                              text={reason.text}
                              label="Why"
                              className="text-[0.8125rem]! leading-relaxed! font-normal"
                            />
                          ))}
                        </div>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ol>
          </div>
        ) : null}
      </QuizStageBody>
    </QuizStage>
  );
}
