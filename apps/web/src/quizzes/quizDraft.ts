import {
  answerLimitStatus,
  countAnswerCharacters,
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

/**
 * A written answer against its limits, as the server will judge it: when
 * AI scores written answers (`aiScoresWritten`), one under the minimum is
 * fine, since the AI gives a short answer that is right partial credit.
 */
export function writtenAnswerStatus(
  text: string,
  question: LearnerQuizAttempt["questions"][number],
  aiScoresWritten: boolean,
) {
  const status = answerLimitStatus(
    text,
    question.answerLimits ?? LEGACY_ANSWER_LIMITS,
  );
  return aiScoresWritten && status === "too_short" ? "ok" : status;
}

export function isQuestionAnswered(
  question: LearnerQuizAttempt["questions"][number],
  draft: QuizAttemptDraft,
  aiScoresWritten = false,
) {
  const answer = draft.answers[question.id];
  if (!answer) return false;
  if (question.questionType === "short_answer") {
    // An answer the server would refuse is not an answer yet: it leaves the
    // question open, so the quiz cannot be handed in around it. That covers
    // a blank, a too-short (unless AI scores it) and a too-long answer as
    // well as unsafe content.
    const text = answer.textResponse ?? "";
    return (
      writtenAnswerStatus(text, question, aiScoresWritten) === "ok" &&
      !hasUnsafeQuizAnswerContent(text)
    );
  }
  return (answer.selectedOptionIds?.length ?? 0) > 0;
}

/** A question that would score 0 if the quiz were handed in now. */
export interface IncompleteQuestion {
  index: number;
  /** What the learner reads: "Question 2 needs 24 more characters". */
  reason: string;
  /**
   * The answer is over its maximum or holds unsafe content. It is not being
   * saved, so "Submit anyway" would grade an older saved answer, or nothing,
   * in its place: the learner has to change it before handing the quiz in.
   */
  mustChange: boolean;
}

const plural = (count: number) => (count === 1 ? "" : "s");

/**
 * Every question that is not ready, in quiz order, with why: a written
 * answer under its minimum says how many characters it still needs, one over
 * its maximum by how many it is over, and one with unsafe content that it
 * must be changed; any other question that does not count as answered is
 * "not answered".
 */
export function incompleteQuestions(
  attempt: LearnerQuizAttempt,
  draft: QuizAttemptDraft,
): IncompleteQuestion[] {
  const aiScoresWritten = attempt.writtenScoredByAi === true;
  return attempt.questions.flatMap((question, index): IncompleteQuestion[] => {
    if (isQuestionAnswered(question, draft, aiScoresWritten)) return [];
    const number = index + 1;
    if (question.questionType === "short_answer") {
      const text = draft.answers[question.id]?.textResponse ?? "";
      const limits = question.answerLimits ?? LEGACY_ANSWER_LIMITS;
      if (hasUnsafeQuizAnswerContent(text)) {
        return [
          {
            index,
            reason: `Question ${number} has content that is not allowed`,
            mustChange: true,
          },
        ];
      }
      const status = answerLimitStatus(text, limits);
      if (status === "too_long") {
        const over = countAnswerCharacters(text) - limits.maxLength;
        return [
          {
            index,
            reason: `Question ${number} is ${over} character${plural(over)} over the limit`,
            mustChange: true,
          },
        ];
      }
      if (status === "too_short") {
        const missing = limits.minLength - countAnswerCharacters(text);
        return [
          {
            index,
            reason: `Question ${number} needs ${missing} more character${plural(missing)}`,
            mustChange: false,
          },
        ];
      }
    }
    return [
      {
        index,
        reason: `Question ${number} is not answered`,
        mustChange: false,
      },
    ];
  });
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
    isQuestionAnswered(question, draft, attempt.writtenScoredByAi === true),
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
