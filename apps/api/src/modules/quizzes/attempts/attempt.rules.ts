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
 * Why a question would score zero for being incomplete: never answered (or
 * only blank), or a written answer under its minimum. Null when nothing is
 * missing; an answer over its maximum is wrong, not missing.
 */
export function incompleteReason(
  item: Pick<GradedItemFacts, "answered" | "limitStatus">,
): "not_answered" | "too_short" | null {
  if (!item.answered || item.limitStatus === "blank") return "not_answered";
  if (item.limitStatus === "too_short") return "too_short";
  return null;
}

/**
 * A learner's own submit (`requireComplete`) is refused while a question is
 * blank, then while a written answer is over its maximum, then while one is
 * under its minimum, so the learner fixes the biggest gap first. When time
 * runs out nothing is refused: a too-short answer still counts as answered
 * (it scores zero), and only an attempt with nothing answered expires.
 *
 * `allowIncomplete` is the learner's "Submit anyway": blank and too-short
 * answers pass and score zero, and the attempt is graded even with nothing
 * answered. An answer over its maximum is still refused.
 */
export function classifyGradedItems(
  items: readonly GradedItemFacts[],
  requireComplete: boolean,
  options: { allowIncomplete?: boolean } = {},
): ClosingDecision {
  if (!requireComplete) {
    return items.some((item) => item.answered)
      ? { kind: "grade" }
      : { kind: "expire" };
  }
  const idsWhere = (matches: (item: GradedItemFacts) => boolean) =>
    items.filter(matches).map((item) => item.questionId);

  if (options.allowIncomplete) {
    const tooLong = idsWhere((item) => item.limitStatus === "too_long");
    return tooLong.length > 0
      ? { kind: "refuse", code: "ANSWER_TOO_LONG", questionIds: tooLong }
      : { kind: "grade" };
  }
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

/**
 * The questions to record a blank answer for when the attempt is graded:
 * those with nothing saved, but only on "Submit anyway". The result then
 * lists them as not answered even when nothing at all was saved. Without a
 * row an all-blank attempt looked like one imported with only its score,
 * whose answers are unknown. A plain submit cannot have such questions, and
 * time running out keeps recording nothing for them.
 */
export function blankAnswersToRecord(
  items: readonly { questionId: string; saved: boolean }[],
  options: { requireComplete: boolean; allowIncomplete: boolean },
): string[] {
  if (!options.requireComplete || !options.allowIncomplete) return [];
  return items.filter((item) => !item.saved).map((item) => item.questionId);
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
