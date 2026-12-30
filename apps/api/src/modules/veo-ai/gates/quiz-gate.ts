/**
 * The quiz gate: what is checked on a drafted quiz beyond each question's
 * own shape (option counts and right answers are checked where the AI's
 * answer is converted, in question-ai/quiz-ai.convert.ts).
 */
import type { GateIssue, GateResult } from "./gate.ts";

/** The parts of a drafted question the gate reads. */
export interface QuizDraftQuestion {
  questionType: string;
  prompt: string;
  options: readonly { text: string; isCorrect: boolean }[];
}

/** The right answer in one place fewer times than this is chance. */
export const MIN_SAME_PLACE = 3;
/** ...and it is a pattern in more than this share of the questions. */
export const SAME_PLACE_SHARE = 0.6;
/** A right option this many times the others' mean length stands out... */
export const LONGER_RATIO = 1.8;
/** ...when it is also at least this many characters longer. */
export const LONGER_BY_CHARS = 20;

/**
 * Lower case, without backticks and quotes, without the punctuation that
 * ends a sentence or clause, spaces collapsed. Operators stay: "2 + 2" and
 * "2 - 2", or "==" and "===", are different questions. A block of code stays
 * as it is: 1 + 2 and "1" + 2 print different things.
 */
function normalise(prompt: string) {
  return prompt
    .split(/(```[\s\S]*?```)/u)
    .map((part, index) => (index % 2 ? part : prose(part)))
    .join(" ")
    .trim();
}
function prose(text: string) {
  return text
    .toLowerCase()
    .replace(/[`'"‘’“”]/gu, "")
    .replace(/[.,;:!?]+(?=\s|$)/gu, "")
    .replace(/\s+/gu, " ")
    .trim();
}

export function samePrompt(left: string, right: string): boolean {
  return normalise(left) === normalise(right);
}

/** Both queues in one piece of code: `nextTick(` and a promise callback. */
const TICK_AND_PROMISE =
  /(?=[\s\S]*nextTick\()(?=[\s\S]*(?:\.then\(|queueMicrotask\(|\bawait\s))/u;
/** Words or code that say whether the file is CommonJS or an ES module. */
const NAMES_MODULE_TYPE =
  /common\s?js|\bmodules?\b|\besm\b|\.[cm]js\b|\brequire\(|^\s*import\s/imu;

/**
 * At the top of a CommonJS file nextTick callbacks run before promise
 * callbacks; in an ES module the promise callbacks come first. Code with
 * both may have two right answers until the question names the kind of file.
 * Only a warning: inside a callback, such as a timer's, both print the same.
 */
function hidesModuleType(prompt: string) {
  return TICK_AND_PROMISE.test(prompt) && !NAMES_MODULE_TYPE.test(prompt);
}

const letter = (place: number) => String.fromCharCode(65 + place);

export function checkQuizDraft(
  questions: readonly QuizDraftQuestion[],
  context: { livePrompts: readonly string[] },
): GateResult {
  const errors: GateIssue[] = [];
  const warnings: GateIssue[] = [];
  const live = new Set(context.livePrompts.map(normalise));

  // Where the one right option sits, over the single-choice questions.
  const places = new Map<number, number>();
  let singleChoice = 0;

  const asked = new Set<string>();
  questions.forEach((question, index) => {
    const at = `Question ${index + 1}`;
    const same = normalise(question.prompt);
    if (live.has(same))
      errors.push({
        index,
        message: `${at} repeats a question this lecture already has.`,
      });
    else if (asked.has(same))
      errors.push({
        index,
        message: `${at} repeats a question of this draft.`,
      });
    asked.add(same);

    if (hidesModuleType(question.prompt))
      warnings.push({
        index,
        message: `${at}: its code may print another order in a CommonJS file than in an ES module. If so, say in the question whether it is CommonJS (require) or an ES module (import).`,
      });

    const right = question.options.filter((option) => option.isCorrect);
    const wrong = question.options.filter((option) => !option.isCorrect);
    if (right.length !== 1) return;

    if (question.questionType === "single_choice") {
      singleChoice += 1;
      const place = question.options.indexOf(right[0]!);
      places.set(place, (places.get(place) ?? 0) + 1);
    }

    if (wrong.length > 0) {
      const mean =
        wrong.reduce((sum, option) => sum + option.text.length, 0) /
        wrong.length;
      const length = right[0]!.text.length;
      if (length >= mean * LONGER_RATIO && length - mean >= LONGER_BY_CHARS)
        warnings.push({
          index,
          message: `${at}: the right option is much longer than the others.`,
        });
    }
  });

  const [place, count] = [...places.entries()].sort(
    (left, right) => right[1] - left[1],
  )[0] ?? [0, 0];
  if (count >= MIN_SAME_PLACE && count / singleChoice > SAME_PLACE_SHARE)
    warnings.unshift({
      index: null,
      message: `The right answer is option ${letter(place)} in ${count} of ${singleChoice} single-choice questions.`,
    });

  return { ok: errors.length === 0, errors, warnings };
}
