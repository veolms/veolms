import type { QuizWrittenGrade } from "@veolms/contracts";
import { nearestLevel, writtenLabel } from "./written-scoring.ts";

/** What an answer row keeps about how it was scored. */
export interface StoredGrade {
  is_correct: boolean | null;
  points_awarded: number | null;
  grade_source?: "key" | "rule" | "ai" | null;
  ai_score?: number | null;
  ai_feedback?: string | null;
  ai_unsure?: boolean;
}

/** Still waiting for the AI: the attempt is being checked and this has no score. */
export function isAwaitingScore(
  beingChecked: boolean,
  answer: StoredGrade | undefined,
) {
  return beingChecked && answer !== undefined && answer.points_awarded === null;
}

/**
 * How a written answer was scored, for the result: the AI's step and its
 * reason (only when `showFeedback`), or "scored by the old rule". Null for
 * other questions and for answers not scored yet.
 */
export function presentWrittenGrade(
  questionType: string,
  answer: StoredGrade | undefined,
  showFeedback: boolean,
): QuizWrittenGrade | null {
  if (questionType !== "short_answer" || !answer) return null;
  if (
    answer.grade_source === "ai" &&
    answer.ai_score !== null &&
    answer.ai_score !== undefined
  ) {
    const level = nearestLevel(Number(answer.ai_score));
    return {
      score: level,
      label: writtenLabel(level),
      feedback: showFeedback ? (answer.ai_feedback ?? null) : null,
      source: "ai",
    };
  }
  if (answer.grade_source === "rule" && answer.points_awarded !== null) {
    const level = answer.is_correct ? 100 : 0;
    return {
      score: level,
      label: writtenLabel(level),
      feedback: null,
      source: "rule",
    };
  }
  return null;
}
