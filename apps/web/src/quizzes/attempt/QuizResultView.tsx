import { useState } from "react";
import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { MinusCircleIcon as MinusCircle } from "@phosphor-icons/react/MinusCircle";
import { XCircleIcon as XCircle } from "@phosphor-icons/react/XCircle";
import {
  QUIZ_QUESTION_CATEGORY_LABELS,
  type QuizQuestionCategory,
  type QuizResult,
} from "@veolms/contracts";
import { Button } from "../../components/Button";
import { LoadingSpinnerIcon } from "../../components/LoadingSpinner";
import { ImportanceStars } from "../ImportancePicker";
import {
  CategoryChip,
  QUESTION_CATEGORIES,
  categoryRank,
} from "../QuestionCategory";
import { formatMarksOutOf } from "../quizMarks";
import { WRITTEN_BY_AI_NOTE, WRITTEN_GRADE_LABEL } from "../writtenGrade";
import { QuizFormattedText } from "./QuizFormattedText";
import { QuizScoreRing } from "./QuizScoreRing";
import {
  QUIZ_EYEBROW,
  QUIZ_HAIRLINE,
  QUIZ_PRIMARY_ACTION,
  QUIZ_RAISED_SURFACE,
  QUIZ_SECONDARY_ACTION,
  QuizStage,
  QuizStageBar,
  QuizStageBody,
  QuizStat,
  quizToneText,
} from "./QuizStage";

type ReviewedAnswer = NonNullable<QuizResult["answers"]>[number];

const FILTER_CHIP =
  "inline-flex h-8 cursor-pointer items-center rounded-full bg-(--card-surface-raised,var(--surface-strong)) px-3 text-xs font-semibold text-(--text-secondary) ring-1 ring-[color-mix(in_srgb,var(--text)_9%,transparent)] transition-colors ring-inset hover:bg-(--card-surface-hover,var(--hover)) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) aria-pressed:bg-[color-mix(in_srgb,var(--accent)_13%,var(--card-surface,var(--surface)))] aria-pressed:text-(--text) aria-pressed:ring-(--accent)";

/** Why a question scored 0 without being answered wrong. */
const INCOMPLETE_LABEL = {
  not_answered: "Not answered",
  too_short: "Too short",
} as const;

/** From this many stars on, an answer is one of the most important. */
const MOST_IMPORTANT = 4;

/**
 * The answers in the order worth going over: the missed ones first, then by
 * category ("core", "important", "optional", then none), then the more
 * stars before the fewer (unrated counts as none), then as the quiz asked
 * them. Each keeps its own question number, so sorting (or filtering) never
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
        (b.answer.importance ?? 0) - (a.answer.importance ?? 0) ||
        a.number - b.number,
    );
}

interface QuizResultViewProps {
  result: QuizResult;
  maxAttempts?: number;
  lessonBadge?: string;
  onBackToVideo?: () => void;
  onContinueCourse?: () => void;
  onRetry?: () => void;
}

export function QuizResultView({
  result,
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
  const headline = checking
    ? "Checking your answers"
    : result.passed
      ? "You passed"
      : onRetry
        ? "Not passed yet"
        : "Not passed";
  const summary = checking
    ? "Your written answers are being scored. This page updates by itself in a few seconds."
    : expired
      ? "The time limit was reached before any answers were saved."
      : result.passed
        ? "Nicely done. This lesson's quiz is complete."
        : onRetry
          ? "You can go over the lesson and take another attempt."
          : "You have used every attempt for this quiz.";
  const answers =
    result.feedbackMode !== "never" && result.answers?.length
      ? result.answers
      : null;
  const [mostImportantOnly, setMostImportantOnly] = useState(false);
  const [categoryFilter, setCategoryFilter] =
    useState<QuizQuestionCategory | null>(null);
  const reviewRows = answers ? reviewOrder(answers) : [];
  const hasMostImportant = reviewRows.some(
    ({ answer }) => (answer.importance ?? 0) >= MOST_IMPORTANT,
  );
  // One chip per category this quiz has, in their review order.
  const presentCategories = QUESTION_CATEGORIES.filter((category) =>
    reviewRows.some(({ answer }) => answer.category === category),
  );
  const activeFilter =
    categoryFilter && presentCategories.includes(categoryFilter)
      ? categoryFilter
      : null;
  // The star filter and the category filter narrow the list together.
  const shownRows = reviewRows.filter(
    ({ answer }) =>
      (!mostImportantOnly ||
        !hasMostImportant ||
        (answer.importance ?? 0) >= MOST_IMPORTANT) &&
      (!activeFilter || answer.category === activeFilter),
  );
  // The step that moves the learner forward gets the filled button: on to
  // the next lesson once passed, another attempt while one is left.
  const continueIsPrimary = result.passed || !onRetry;
  const scoredByAi = Boolean(
    answers?.some((answer) => answer.writtenGrade?.source === "ai") ||
    (checking &&
      answers?.some((answer) => typeof answer.textResponse === "string")),
  );

  return (
    <QuizStage label="Quiz result">
      <QuizStageBar onBackToVideo={onBackToVideo} context={lessonBadge} />
      <QuizStageBody className="pt-4 pb-6 sm:pt-7 sm:pb-9">
        <div className="flex flex-col items-center gap-5 text-center sm:flex-row sm:items-center sm:gap-8 sm:text-left">
          <QuizScoreRing percentage={result.percentage} tone={tone} />
          <div className="min-w-0 flex-1">
            <p className={QUIZ_EYEBROW}>
              {expired ? "Time ran out" : "Quiz completed"}
            </p>
            {checking ? (
              <span className="mt-2 inline-flex text-(--muted)" aria-hidden>
                <LoadingSpinnerIcon size={18} />
              </span>
            ) : null}
            <h1
              className={`mt-1.5 text-2xl font-bold tracking-tight sm:text-[1.75rem] ${quizToneText(tone)}`}
            >
              {headline}
            </h1>
            <p className="mt-1.5 text-sm leading-relaxed text-(--text-secondary)">
              {summary}
            </p>
            <dl className="mt-4 grid grid-cols-2 gap-2.5 text-left sm:max-w-sm">
              <QuizStat
                label="Marks"
                value={
                  checking
                    ? "Being checked"
                    : formatMarksOutOf(result.score, result.maxScore)
                }
              />
              <QuizStat
                label="Attempt"
                value={`${result.attemptNumber}${maxAttempts > 1 ? ` of ${maxAttempts}` : ""}`}
              />
            </dl>
          </div>
        </div>

        {onRetry || onContinueCourse ? (
          <div className="mt-6 flex flex-col gap-2.5 sm:mt-7 sm:flex-row">
            {onContinueCourse && continueIsPrimary ? (
              <Button
                onClick={onContinueCourse}
                className={QUIZ_PRIMARY_ACTION}
              >
                Continue course
              </Button>
            ) : null}
            {onRetry ? (
              <Button
                motion={
                  continueIsPrimary && onContinueCourse ? "static" : "lift"
                }
                onClick={onRetry}
                className={
                  continueIsPrimary && onContinueCourse
                    ? QUIZ_SECONDARY_ACTION
                    : QUIZ_PRIMARY_ACTION
                }
              >
                Try another attempt
              </Button>
            ) : null}
            {onContinueCourse && !continueIsPrimary ? (
              <Button
                motion="static"
                onClick={onContinueCourse}
                className={QUIZ_SECONDARY_ACTION}
              >
                Continue course
              </Button>
            ) : null}
          </div>
        ) : null}

        {answers ? (
          <div
            className={`mt-7 border-t pt-6 sm:mt-9 sm:pt-7 ${QUIZ_HAIRLINE}`}
          >
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
              <h2 className="text-base font-bold text-(--text)">
                Answer review
              </h2>
              {/* Each filter is only offered when there is something to
                  narrow the list to. */}
              <div className="flex flex-wrap items-center gap-1.5">
                {hasMostImportant ? (
                  <button
                    type="button"
                    aria-pressed={mostImportantOnly}
                    onClick={() => setMostImportantOnly((current) => !current)}
                    className={FILTER_CHIP}
                  >
                    Revisit the most important
                  </button>
                ) : null}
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
                      <div className="flex items-start justify-between gap-3">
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
                        <div className="flex shrink-0 flex-col items-end gap-1">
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
                          <ImportanceStars value={answer.importance} />
                          <CategoryChip category={answer.category} />
                        </div>
                      </div>
                      <dl className="mt-2 grid gap-1 text-[0.8125rem] leading-relaxed">
                        <div className="flex gap-1.5">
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
                          <div className="flex gap-1.5">
                            <dt className="shrink-0 font-semibold text-(--muted)">
                              Correct answer
                            </dt>
                            <dd className="min-w-0 wrap-break-word text-(--text-secondary)">
                              {answer.correctOptionTexts.join(" or ")}
                            </dd>
                          </div>
                        ) : null}
                        {answer.writtenGrade?.feedback ? (
                          <div className="flex gap-1.5">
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
