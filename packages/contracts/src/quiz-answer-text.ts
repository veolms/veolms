import { z } from "zod";

/**
 * A typed quiz answer is free text: any language, any symbols, code, over
 * as many lines as it takes.
 *
 * It is never refused for what it says. A course on HTML or SQL has answers
 * that read like an attack, and a filter that turned those away would turn
 * away the right answer. What keeps the platform safe is that the answer is
 * only ever handled as text: stored through bound parameters, sent back as a
 * JSON string, shown as text and never as markup.
 *
 * What is removed here is what is not text a person typed and can break or
 * mislead a layer that handles it.
 *
 * Shared by the web and the API, so the count a learner sees while typing
 * and the count the API grades against are made the same way.
 */

/**
 * Every way a line can end, so an answer written on Windows, pasted from a
 * document or typed on a phone is stored with one kind of line break.
 */
const LINE_BREAKS = /\r\n|[\r\u0085\u2028\u2029]/g;

/**
 * NUL and the other control characters, except the tab and the line break a
 * written answer is made of. PostgreSQL refuses NUL in `text` and `jsonb`:
 * one in an answer failed the save of every answer sent with it.
 */
const CONTROL_CHARACTERS = /[^\P{Cc}\t\n]/gu;

/** A run of blank lines longer than this is padding, not writing. */
const EXCESS_BLANK_LINES = /\n{4,}/g;

/** Half of a surrogate pair: not a character, and refused by `jsonb` too. */
const LONE_SURROGATES = /\p{Cs}/gu;

/**
 * Characters that are invisible and change how the text around them is
 * drawn: direction overrides and isolates, the zero-width space, the word
 * joiner, the byte-order mark. They let an answer be shown as something
 * other than what was stored. The joiners that Indic scripts and emoji
 * need (U+200C, U+200D) are not among them.
 */
const DISPLAY_SPOOFING_CHARACTERS =
  /[\u200B\u2060\uFEFF\u202A-\u202E\u2066-\u2069]/g;

/** A typed answer as it is stored. */
export function cleanQuizTextAnswer(value: string): string {
  return value
    .replace(LINE_BREAKS, "\n")
    .replace(CONTROL_CHARACTERS, "")
    .replace(LONE_SURROGATES, "")
    .replace(DISPLAY_SPOOFING_CHARACTERS, "")
    .normalize("NFC")
    .replace(EXCESS_BLANK_LINES, "\n\n\n")
    .trim();
}

/**
 * The longest answer a learner can type into a short-answer question. It is
 * also the largest `maxLength` an author can give a question.
 */
export const QUIZ_TEXT_RESPONSE_MAX_LENGTH = 2000;

/**
 * The most a `textResponse` may carry on the wire, in UTF-16 units. An answer
 * within its question's limits in characters can be several times longer in
 * UTF-16 (an emoji or a Hindi syllable is more than one unit), so this cap
 * only stops a runaway request; the question's own limits are checked on the
 * counted characters.
 */
export const QUIZ_TEXT_RESPONSE_RAW_MAX = 8000;

/** What a new written-answer question asks for, and what the editor pre-fills. */
export const DEFAULT_ANSWER_LIMITS = {
  minLength: 60,
  maxLength: 1000,
} as const;

/**
 * What a written-answer question saved before limits existed allows: any
 * answer that is not blank, up to the old cap. It applies to every question
 * with no stored limits until its author saves and republishes it.
 */
export const LEGACY_ANSWER_LIMITS = { minLength: 0, maxLength: 2000 } as const;

/** The shortest and longest written answer a question accepts, in characters. */
export const quizAnswerLimitsSchema = z
  .strictObject({
    minLength: z.number().int().min(0),
    // A maximum of 0 would make a question nobody can answer: any text is
    // too long and a blank is not answered.
    maxLength: z
      .number()
      .int()
      .min(1, "The maximum length must be at least 1 character.")
      .max(QUIZ_TEXT_RESPONSE_MAX_LENGTH),
  })
  .refine((limits) => limits.minLength <= limits.maxLength, {
    message: "The minimum length cannot be more than the maximum length.",
    path: ["minLength"],
  });
export type QuizAnswerLimits = z.infer<typeof quizAnswerLimitsSchema>;

/** The one thing a grapheme count needs from `Intl.Segmenter`. */
type GraphemeSegmenter = { segment(input: string): Iterable<unknown> };

/**
 * Characters as a reader sees them: an emoji with a skin tone, a family
 * emoji or a Hindi syllable is one. Without a segmenter (an older browser)
 * it counts code points, which can be more for those same characters.
 */
export function countGraphemes(
  text: string,
  segmenter: GraphemeSegmenter | null,
): number {
  if (segmenter === null) {
    return Array.from(text).length;
  }
  let count = 0;
  for (const _segment of segmenter.segment(text)) {
    count += 1;
  }
  return count;
}

/**
 * Made on the first count and kept, never when this module loads: the
 * contracts load on every page, and some browsers still in use (Firefox
 * before 125) have no `Intl.Segmenter`. `undefined` means not looked for yet.
 */
let graphemeSegmenter: GraphemeSegmenter | null | undefined;

function getGraphemeSegmenter(): GraphemeSegmenter | null {
  if (graphemeSegmenter === undefined) {
    graphemeSegmenter =
      typeof Intl.Segmenter === "function"
        ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
        : null;
  }
  return graphemeSegmenter;
}

/** How long a written answer is, counted on the text as it would be stored. */
export function countAnswerCharacters(value: string): number {
  return countGraphemes(cleanQuizTextAnswer(value), getGraphemeSegmenter());
}

export type AnswerLimitStatus = "blank" | "too_short" | "ok" | "too_long";

/**
 * Where a written answer stands against its question's limits. A blank
 * answer is `blank` whatever the limits are, even with no minimum.
 */
export function answerLimitStatus(
  text: string,
  limits: QuizAnswerLimits,
): AnswerLimitStatus {
  const count = countAnswerCharacters(text);
  if (count === 0) {
    return "blank";
  }
  if (count < limits.minLength) {
    return "too_short";
  }
  if (count > limits.maxLength) {
    return "too_long";
  }
  return "ok";
}
