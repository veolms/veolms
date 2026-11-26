import {
  answerLimitStatus,
  hasUnsafeQuizAnswerContent,
  LEGACY_ANSWER_LIMITS,
  type BulkQuizAnswersRequest,
  type LearnerQuizAttempt,
  type QuizResponseValue,
} from "@veolms/contracts";

export interface QuizAttemptDraft {
  answers: Record<string, QuizResponseValue>;
  currentQuestionId: string | null;
}

export function isQuestionAnswered(
  question: LearnerQuizAttempt["questions"][number],
  draft: QuizAttemptDraft,
) {
  const answer = draft.answers[question.id];
  if (!answer) return false;
  if (question.questionType === "short_answer") {
    // An answer the server would refuse is not an answer yet: it leaves the
    // question open, so the quiz cannot be handed in around it. That covers
    // a blank, a too-short and a too-long answer as well as unsafe content.
    const text = answer.textResponse ?? "";
    return (
      answerLimitStatus(text, question.answerLimits ?? LEGACY_ANSWER_LIMITS) ===
        "ok" && !hasUnsafeQuizAnswerContent(text)
    );
  }
  return (answer.selectedOptionIds?.length ?? 0) > 0;
}

/** True while any written answer holds something the server would refuse. */
export function hasRefusedAnswer(
  attempt: LearnerQuizAttempt,
  draft: QuizAttemptDraft,
) {
  return attempt.questions.some(
    (question) =>
      question.questionType === "short_answer" &&
      hasUnsafeQuizAnswerContent(
        draft.answers[question.id]?.textResponse ?? "",
      ),
  );
}

/**
 * The draft without the written answers that are over their question's
 * maximum. The server refuses a save holding one of them, and refuses the
 * whole batch with it, so autosave sends the rest and that one answer waits
 * until it is short enough. Everything else is kept as it is.
 */
export function withoutOverLimitAnswers(
  attempt: LearnerQuizAttempt,
  draft: QuizAttemptDraft,
): QuizAttemptDraft {
  const overLimit = new Set(
    attempt.questions
      .filter(
        (question) =>
          question.questionType === "short_answer" &&
          answerLimitStatus(
            draft.answers[question.id]?.textResponse ?? "",
            question.answerLimits ?? LEGACY_ANSWER_LIMITS,
          ) === "too_long",
      )
      .map((question) => question.id),
  );
  if (overLimit.size === 0) return draft;
  return {
    ...draft,
    answers: Object.fromEntries(
      Object.entries(draft.answers).filter(
        ([questionId]) => !overLimit.has(questionId),
      ),
    ),
  };
}

export function answeredQuestionCount(
  attempt: LearnerQuizAttempt,
  draft: QuizAttemptDraft,
) {
  return attempt.questions.filter((question) =>
    isQuestionAnswered(question, draft),
  ).length;
}

export function hasAnsweredEveryQuestion(
  attempt: LearnerQuizAttempt,
  draft: QuizAttemptDraft,
) {
  return answeredQuestionCount(attempt, draft) === attempt.questions.length;
}

/** The only payload shape used by the attempt autosync boundary. */
export function toBulkQuizAnswers(
  draft: QuizAttemptDraft,
): BulkQuizAnswersRequest {
  return {
    answers: Object.entries(draft.answers).map(
      ([questionId, responseValue]) => ({
        questionId,
        responseValue,
      }),
    ),
  };
}

/**
 * How far the server's clock is ahead of this device's, from the server
 * time sent with the attempt and the moment that response arrived. Zero
 * when either is missing.
 */
export function serverClockOffsetMs(
  serverNow: string | undefined,
  receivedAtMs: number,
) {
  const serverNowMs = serverNow ? Date.parse(serverNow) : Number.NaN;
  return Number.isFinite(serverNowMs) && receivedAtMs > 0
    ? serverNowMs - receivedAtMs
    : 0;
}

export function formatQuizRemainingTime(seconds: number) {
  const safeSeconds = Math.max(0, Math.floor(seconds));
  return `${Math.floor(safeSeconds / 60)}:${String(safeSeconds % 60).padStart(2, "0")}`;
}
