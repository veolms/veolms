import type { Json } from "@veolms/database";
import {
  DEFAULT_ANSWER_LIMITS,
  quizAnswerLimitsSchema,
  type QuizAnswerLimits,
  type QuizQuestionType,
} from "@veolms/contracts";
import { AppError } from "../../../lib/errors.ts";

/**
 * A written answer's length limits live in the question's `configuration`
 * JSON as `answerLimits`, beside `sourceQuestionId`. These helpers read and
 * write that one key and leave every other key as it is. A short answer with
 * no stored limits is a legacy question: it keeps `LEGACY_ANSWER_LIMITS`
 * until its author saves it from the editor and republishes it.
 */

/** A question's `configuration` as an object, or `{}` when it is not one. */
export function configurationOf(value: unknown): Record<string, Json> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, Json>)
    : {};
}

/** Stored limits when they are well formed, otherwise null. */
export function parseAnswerLimits(value: unknown): QuizAnswerLimits | null {
  const parsed = quizAnswerLimitsSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** The limits an author sees: only a short answer has them. */
export function shownAnswerLimits(
  questionType: string,
  stored: unknown,
): QuizAnswerLimits | null {
  return questionType === "short_answer" ? parseAnswerLimits(stored) : null;
}

/**
 * The configuration to store after an author saves a question.
 * - Not a short answer: the limits are removed.
 * - Limits sent: they are stored. `null` sent: they are removed (legacy).
 * - Nothing sent: a new question, or one that has just become a short
 *   answer, gets `DEFAULT_ANSWER_LIMITS`; a short answer that stays one
 *   keeps what it has (none, for a legacy question).
 */
export function mergeAnswerLimitsIntoConfiguration(input: {
  existing: unknown;
  answerLimits: QuizAnswerLimits | null | undefined;
  questionType: QuizQuestionType;
  previousType: QuizQuestionType | null;
}): Record<string, Json> {
  const configuration: Record<string, Json> = {
    ...configurationOf(input.existing),
  };
  if (input.questionType !== "short_answer") {
    delete configuration.answerLimits;
    return configuration;
  }
  if (input.answerLimits) {
    configuration.answerLimits = {
      minLength: input.answerLimits.minLength,
      maxLength: input.answerLimits.maxLength,
    };
  } else if (input.answerLimits === null) {
    delete configuration.answerLimits;
  } else if (input.previousType !== "short_answer") {
    configuration.answerLimits = { ...DEFAULT_ANSWER_LIMITS };
  }
  return configuration;
}

/** Limits belong to a written answer; a choice question refuses them. */
export function assertAnswerLimitsFit(
  questionType: QuizQuestionType,
  answerLimits: QuizAnswerLimits | null | undefined,
): void {
  if (questionType !== "short_answer" && answerLimits)
    throw new AppError(
      400,
      "ANSWER_LIMITS_ONLY_SHORT_ANSWER",
      "Only a written-answer question has a minimum and maximum length.",
    );
}
