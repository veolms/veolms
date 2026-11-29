import {
  answerLimitStatus,
  LEGACY_ANSWER_LIMITS,
  type QuizAnswerLimits,
} from "@veolms/contracts";

export interface QuizGradeQuestion {
  questionType?: string;
  points: number;
  selectedOptionIds?: readonly string[];
  correctOptionIds?: readonly string[];
  textResponse?: string | null;
  /**
   * A written answer's limits. Null or omitted for a question saved before
   * limits existed, which keeps `LEGACY_ANSWER_LIMITS`.
   */
  answerLimits?: QuizAnswerLimits | null;
}

export function gradeQuizQuestion({
  questionType,
  points,
  selectedOptionIds = [],
  correctOptionIds = [],
  textResponse,
  answerLimits,
}: QuizGradeQuestion) {
  if (questionType === "short_answer") {
    // A short answer is a free response: there is no key to match it
    // against. Anything the learner wrote within the question's limits earns
    // the points; a blank answer, one made only of characters that are not
    // text, or one shorter or longer than the limits allow earns none.
    const isCorrect =
      answerLimitStatus(
        textResponse ?? "",
        answerLimits ?? LEGACY_ANSWER_LIMITS,
      ) === "ok";
    return { isCorrect, pointsAwarded: isCorrect ? points : 0 };
  }
  const selected = [...new Set(selectedOptionIds)].sort();
  const correct = [...new Set(correctOptionIds)].sort();
  const isCorrect =
    selected.length === correct.length &&
    selected.every((id, index) => id === correct[index]);
  return { isCorrect, pointsAwarded: isCorrect ? points : 0 };
}

export function hasQuizAnswer(
  value:
    | {
        selectedOptionIds?: readonly string[];
        textResponse?: string | null;
      }
    | null
    | undefined,
) {
  if (!value) return false;
  if (value.selectedOptionIds && value.selectedOptionIds.length > 0)
    return true;
  if (
    typeof value.textResponse === "string" &&
    value.textResponse.trim().length > 0
  )
    return true;
  return false;
}
