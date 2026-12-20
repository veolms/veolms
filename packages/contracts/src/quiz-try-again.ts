import { cleanQuizTextAnswer } from "./quiz-answer-text.ts";
import type { QuizPreviousAttempt, QuizResponseValue } from "./quiz.ts";

/** No choice and no visible text. The API's `hasQuizAnswer` is the same test. */
const isBlank = (value: QuizResponseValue | undefined) =>
  !value ||
  (value.selectedOptionIds.length === 0 &&
    !/\S/.test(cleanQuizTextAnswer(value.textResponse ?? "")));

/**
 * Two answers are the same when they pick the same options (order does not
 * matter) and write the same text once cleaned. Missing and blank are the same.
 */
export function isSameQuizAnswer(
  a: QuizResponseValue | undefined,
  b: QuizResponseValue | undefined,
): boolean {
  if (isBlank(a) || isBlank(b)) {
    return isBlank(a) && isBlank(b);
  }
  const first = new Set(a?.selectedOptionIds);
  const second = new Set(b?.selectedOptionIds);
  return (
    first.size === second.size &&
    [...first].every((id) => second.has(id)) &&
    cleanQuizTextAnswer(a?.textResponse ?? "") ===
      cleanQuizTextAnswer(b?.textResponse ?? "")
  );
}

export type TryComparison = {
  direction: "more" | "same" | "fewer";
  unit: "marks" | "percent";
  amount: number;
};

/**
 * This try against the last one: marks when both tries used the same quiz
 * version, percentages when the quiz changed in between.
 */
export function compareWithLastTry(
  now: { score: number; percentage: number },
  last: QuizPreviousAttempt,
): TryComparison {
  const unit = last.sameQuizVersion ? "marks" : "percent";
  const change =
    unit === "marks"
      ? now.score - last.scoreObtained
      : now.percentage - last.scorePercentage;
  const amount =
    unit === "marks"
      ? Math.round(Math.abs(change) * 100) / 100
      : Math.round(Math.abs(change));
  const direction = amount === 0 ? "same" : change > 0 ? "more" : "fewer";
  return { direction, unit, amount };
}

export function tryComparisonText({
  direction,
  unit,
  amount,
}: TryComparison): string {
  const shown = unit === "percent" ? `${amount}%` : `${amount}`;
  if (direction === "same") return "Same as your last try";
  return direction === "more"
    ? `+${shown} this try`
    : `${shown} fewer than your last try`;
}

/** Whole percent points still missing to pass; 0 once passed. */
export function percentNeededToPass(
  percentage: number,
  passPercentage: number,
): number {
  return Math.max(0, Math.ceil(passPercentage - percentage));
}

/**
 * An answer that earned less than the question is worth. A question worth 0
 * or without a mark yet is never short. The API marks "Wrong last time" the
 * same way, so the result and the retry count the same questions.
 */
export function fellShortOfFullMarks(
  pointsAwarded: number | null | undefined,
  pointsPossible: number | null | undefined,
): boolean {
  return (
    typeof pointsAwarded === "number" &&
    typeof pointsPossible === "number" &&
    pointsAwarded < pointsPossible
  );
}
