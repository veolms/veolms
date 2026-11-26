import type { AnswerLimitStatus } from "@veolms/contracts";
import type { ValidationIssue } from "../../../lib/errors.ts";

/**
 * The rules that decide how an attempt closes, kept free of the database so
 * they can be tested on their own. `attempt.closing.ts` gathers the facts and
 * acts on the decision.
 */

/** What closing needs to know about one graded question. */
export interface GradedItemFacts {
  questionId: string;
  /** Something was saved for it: a choice or text that is not blank. */
  answered: boolean;
  /** A written answer against its limits; null for a choice question. */
  limitStatus: AnswerLimitStatus | null;
}

export type ClosingDecision =
  | {
      kind: "refuse";
      code: "ALL_QUESTIONS_REQUIRED" | "ANSWER_TOO_LONG" | "ANSWER_TOO_SHORT";
      questionIds: string[];
    }
  | { kind: "expire" }
  | { kind: "grade" };

/**
 * A learner's own submit (`requireComplete`) is refused while a question is
 * blank, then while a written answer is over its maximum, then while one is
 * under its minimum, so the learner fixes the biggest gap first. When time
 * runs out nothing is refused: a too-short answer still counts as answered
 * (it scores zero), and only an attempt with nothing answered expires.
 */
export function classifyGradedItems(
  items: readonly GradedItemFacts[],
  requireComplete: boolean,
): ClosingDecision {
  if (!requireComplete) {
    return items.some((item) => item.answered)
      ? { kind: "grade" }
      : { kind: "expire" };
  }
  const idsWhere = (matches: (item: GradedItemFacts) => boolean) =>
    items.filter(matches).map((item) => item.questionId);

  const blank = idsWhere((item) => !item.answered);
  if (blank.length > 0)
    return {
      kind: "refuse",
      code: "ALL_QUESTIONS_REQUIRED",
      questionIds: blank,
    };
  const tooLong = idsWhere((item) => item.limitStatus === "too_long");
  if (tooLong.length > 0)
    return { kind: "refuse", code: "ANSWER_TOO_LONG", questionIds: tooLong };
  // An answered item counted as blank is one whose text is only characters
  // that are not text; it is short of any answer at all.
  const tooShort = idsWhere(
    (item) => item.limitStatus === "too_short" || item.limitStatus === "blank",
  );
  if (tooShort.length > 0)
    return { kind: "refuse", code: "ANSWER_TOO_SHORT", questionIds: tooShort };
  return { kind: "grade" };
}

/** The questions an error is about, each named by its path. */
export function answerIssues(
  questionIds: readonly string[],
  message: string,
): ValidationIssue[] {
  return questionIds.map((questionId) => ({
    path: `/questions/${questionId}`,
    message,
  }));
}
