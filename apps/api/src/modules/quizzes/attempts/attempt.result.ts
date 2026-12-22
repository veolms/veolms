import {
  answerLimitStatus,
  LEGACY_ANSWER_LIMITS,
  type QuizPreviousAttempt,
  type QuizQuestionCategory,
  type QuizResponseValue,
} from "@veolms/contracts";
import {
  isAwaitingScore,
  presentWrittenGrade,
  type StoredGrade,
} from "../grading/written-grade.presenter.ts";
import { shownAnswerLimits } from "../shared/quiz.answer-limits.ts";
import { gradeQuizQuestion, hasQuizAnswer } from "../shared/quiz.grading.ts";
import { passMarkOf } from "./attempt.pass-mark.ts";
import { incompleteReason } from "./attempt.rules.ts";

type FeedbackMode = "after_submit" | "after_attempt" | "never";

interface ResultAttempt {
  id: string;
  attempt_number: number;
  status: "in_progress" | "submitted" | "graded" | "expired";
  score_obtained: number | null;
  max_score: number | null;
  score_percentage: number | null;
  is_passed: boolean | null;
  /** The pass mark `is_passed` was judged by, when it was kept. */
  pass_percentage?: number | string | null;
  /** Set while the AI is to score the written answers. */
  grading_next_at?: Date | null;
}
interface ResultAssignment {
  feedback_mode: FeedbackMode;
  pass_percentage: number | string;
  max_attempts: number;
  available_until: Date | null;
}
interface ResultQuestion {
  id: string;
  question_type: string;
  points: number;
  prompt?: string;
  explanation?: string | null;
  importance?: number | null;
  category?: QuizQuestionCategory | null;
  /** `configuration->'answerLimits'` as stored; read only for a short answer. */
  answer_limits?: unknown;
}
interface ResultOption {
  id: string;
  question_id: string;
  option_text: string;
  is_correct: boolean;
  /** Read only where the result will show it. */
  feedback?: string | null;
}
interface ResultAnswer extends StoredGrade {
  question_id: string;
  response_value: unknown;
}

/** Submitted, and the AI has not scored the written answers yet. */
export function isBeingChecked(
  attempt: Pick<ResultAttempt, "status" | "grading_next_at">,
) {
  return attempt.status === "submitted" && Boolean(attempt.grading_next_at);
}

/** How much of an attempt's outcome its learner is shown. */
export interface ResultScope {
  /** The result lists each answer with whether it was right. */
  includeFeedback: boolean;
  /** The correct answers and explanations are shown as well. */
  revealAnswers: boolean;
}

export function shouldRevealAnswers(
  feedbackMode: string,
  attemptNumber: number,
  maxAttempts: number,
  availableUntil: Date | null,
  now: Date = new Date(),
) {
  if (feedbackMode === "after_submit") return true;
  if (feedbackMode === "after_attempt") {
    return (
      attemptNumber >= maxAttempts ||
      Boolean(availableUntil && availableUntil <= now)
    );
  }
  return false;
}

export function resultScope(
  attempt: Pick<ResultAttempt, "status" | "attempt_number">,
  assignment: ResultAssignment,
  now: Date = new Date(),
): ResultScope {
  return {
    includeFeedback:
      assignment.feedback_mode !== "never" && attempt.status !== "in_progress",
    revealAnswers: shouldRevealAnswers(
      assignment.feedback_mode,
      attempt.attempt_number,
      assignment.max_attempts,
      assignment.available_until,
      now,
    ),
  };
}

/**
 * The wire shape of an attempt's result (`quizResultSchema`). The caller
 * supplies only what `scope` allows: no answers at all when feedback is off,
 * and no explanations while the correct answers are still withheld.
 */
export function presentAttemptResult(input: {
  attempt: ResultAttempt;
  assignment: ResultAssignment;
  scope: ResultScope;
  questions: readonly ResultQuestion[];
  options: readonly ResultOption[];
  answers: readonly ResultAnswer[];
  /** The try before this one, when it is comparable. */
  previousAttempt?: QuizPreviousAttempt | null;
}) {
  const { attempt, assignment, scope, questions, options, answers } = input;
  // A question with nothing saved is listed as not answered, but only when
  // the attempt has answers at all: an attempt imported with just its score
  // has none, and must not read as every question left blank.
  const listUnanswered = answers.length > 0;
  const beingChecked = isBeingChecked(attempt);
  return {
    attemptId: attempt.id,
    attemptNumber: attempt.attempt_number,
    score: Number(attempt.score_obtained ?? 0),
    maxScore: Number(
      attempt.max_score ??
        questions.reduce((sum, question) => sum + Number(question.points), 0),
    ),
    percentage: Number(attempt.score_percentage ?? 0),
    passPercentage: passMarkOf(attempt, assignment),
    previousAttempt: input.previousAttempt ?? null,
    passed: Boolean(attempt.is_passed),
    status: attempt.status,
    ...(beingChecked ? { beingChecked: true } : {}),
    feedbackMode: assignment.feedback_mode,
    ...(scope.includeFeedback
      ? {
          // In question order, so the response to a submit and a later read
          // of the same result list the answers identically.
          answers: questions.flatMap((question) => {
            const answer = answers.find(
              (item) => item.question_id === question.id,
            );
            if (!answer && !listUnanswered) return [];
            const response = (answer?.response_value ?? {
              selectedOptionIds: [],
            }) as QuizResponseValue;
            const selected = response.selectedOptionIds ?? [];
            const textResponse = response.textResponse ?? null;
            const questionOptions = options.filter(
              (option) => option.question_id === question.id,
            );
            const correctOptions = questionOptions.filter(
              (option) => option.is_correct,
            );
            // A short answer has no key. Questions written before it
            // became a free response may still hold accepted answers;
            // they are not a "correct answer" to show.
            const correctTexts =
              question.question_type === "short_answer"
                ? []
                : correctOptions.map((option) => option.option_text);
            const answerLimits = shownAnswerLimits(
              question.question_type,
              question.answer_limits,
            );
            const graded = gradeQuizQuestion({
              questionType: question.question_type,
              points: Number(question.points),
              selectedOptionIds: selected,
              correctOptionIds: correctOptions.map((option) => option.id),
              textResponse,
              answerLimits,
            });
            // Why it scored zero without being wrong: nothing written or
            // chosen, or a written answer under its minimum. One the AI
            // scored was judged on what it says, not on its length.
            const measuredReason = incompleteReason({
              answered: hasQuizAnswer(response),
              limitStatus:
                question.question_type === "short_answer"
                  ? answerLimitStatus(
                      textResponse ?? "",
                      answerLimits ?? LEGACY_ANSWER_LIMITS,
                    )
                  : null,
            });
            // Waiting for the AI: no mark yet, and never the old rule's.
            const awaiting = isAwaitingScore(beingChecked, answer);
            const reason =
              measuredReason === "too_short" &&
              (answer?.grade_source === "ai" || awaiting)
                ? null
                : measuredReason;
            return [
              {
                questionId: question.id,
                prompt: question.prompt ?? "",
                selectedOptionTexts: questionOptions
                  .filter((option) => selected.includes(option.id))
                  .map((option) => option.option_text),
                correctOptionTexts: scope.revealAnswers ? correctTexts : [],
                textResponse,
                // Nothing saved is never right, whatever the key says.
                isCorrect:
                  answer && !awaiting
                    ? Boolean(answer.is_correct ?? graded.isCorrect)
                    : false,
                pointsAwarded:
                  answer && !awaiting
                    ? Number(answer.points_awarded ?? graded.pointsAwarded)
                    : 0,
                pointsPossible: Number(question.points),
                // The AI's reason may hint at the answer: shown only once
                // the correct answers are.
                writtenGrade: presentWrittenGrade(
                  question.question_type,
                  answer,
                  scope.revealAnswers,
                ),
                explanation: scope.revealAnswers
                  ? (question.explanation ?? null)
                  : null,
                pickedOptionFeedback: scope.revealAnswers
                  ? questionOptions.flatMap((option) =>
                      selected.includes(option.id) && option.feedback
                        ? [{ optionId: option.id, text: option.feedback }]
                        : [],
                    )
                  : [],
                importance: question.importance ?? null,
                category: question.category ?? null,
                incompleteReason: reason,
              },
            ];
          }),
        }
      : {}),
  };
}
