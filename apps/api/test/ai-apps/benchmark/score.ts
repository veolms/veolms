/** Scores that need no AI. Each is a share from 0 to 1, or null: it does not apply. */
import { samePrompt } from "../../../src/modules/veo-ai/gates/quiz-gate.ts";
import type { GateResult } from "../../../src/modules/veo-ai/gates/gate.ts";
import { checkLabDraft } from "../../../src/modules/veo-ai/gates/lab-gate.ts";
import { checkNoteDraft } from "../../../src/modules/veo-ai/gates/note-gate.ts";
import { checkQuiz } from "../../../src/modules/veo-ai/tools/quiz.tools.ts";
import { saidBetween, type Lecture } from "../lectures.ts";
import type { Draft } from "./drafts.ts";
import { answerOf, labWorks } from "./run-code.ts";
import { QUESTIONS } from "./ways.ts";

export const CHECK_SCORES = {
  passes: "Passes our checks",
  moment: "Names the right moment",
  code: "Its code gives that answer",
  spread: "Spread over the lecture",
  repeats: "Says nothing twice",
  short: "Short sentences",
} as const;
export type Scores<Name extends string = string> = Record<Name, number | null>;

const PARTS = 10;
const MOST_WORDS = 20;
/** Words shared by two items that say the same. */
const ALIKE = 0.6;
/** Fewer words than this are alike by chance. */
const FEW_WORDS = 6;

export const share = (values: readonly boolean[]) =>
  values.length > 0 ? values.filter(Boolean).length / values.length : null;

/** Its words, without the short ones, which are in every sentence. */
const wordsOf = (text: string) =>
  new Set(
    (text.toLowerCase().match(/\d[\d.]*\d|\d|[\p{L}_]{4,}/gu) ?? []).map(
      (word) => word.replace(/s$/u, ""),
    ),
  );

/**
 * Where in the lecture each word is said. A word that is said everywhere
 * says little about the place: it weighs a tenth of one said in one part.
 */
function placesIn(lecture: Lecture) {
  const parts = Array.from({ length: PARTS }, () => new Set<string>());
  for (const { at, text } of lecture.lines) {
    const part = Math.min(
      PARTS - 1,
      Math.floor((at / lecture.seconds) * PARTS),
    );
    for (const word of wordsOf(text)) parts[part]!.add(word);
  }
  const weight = (word: string) => {
    const times = parts.filter((part) => part.has(word)).length;
    return times === 0 ? 0 : 1 / times;
  };
  const weigh = (words: Iterable<string>) =>
    [...words].reduce((sum, word) => sum + weight(word), 0);
  return {
    weigh,
    /** The part a text is about; null when it is about none. */
    partOf(text: string) {
      const words = [...wordsOf(text)];
      const found = parts.map((part) =>
        weigh(words.filter((word) => part.has(word))),
      );
      const best = Math.max(...found);
      return best >= 1 ? found.indexOf(best) : null;
    },
  };
}

function checked(draft: Draft): GateResult {
  if (draft.questions) return checkQuiz(draft.questions, []);
  // The times have a score of their own.
  if (draft.note) return checkNoteDraft(draft.note.doc, [], [], true);
  return checkLabDraft(draft.lab!, [], true);
}

const sentencesIn = (text: string) =>
  text
    .replace(/```.*?```/gsu, "")
    .replace(/`[^`]*`/gu, "code")
    .split(/(?<=[.!?:])\s+|\n+/u)
    .filter((sentence) => /\p{L}/u.test(sentence));

export async function checkScores(
  draft: Draft,
  lecture: Lecture,
  /** Who was not shown the times cannot name one. */
  { timesShown }: { timesShown: boolean },
): Promise<{ scores: Scores<keyof typeof CHECK_SCORES>; faults: string[] }> {
  const faults: string[] = [];
  const { items, passages } = draft;
  const places = placesIn(lecture);

  const check = checked(draft);
  faults.push(...check.errors.map((error) => error.message));

  const rightMoment = items.map(({ name, text, from, to }) => {
    if (from === null || to === null) return false;
    // Most of the lecture is no moment; a part of a note may be a long one.
    const quarter = Math.max(120, lecture.seconds / 4);
    const isMoment =
      to - from <= (draft.kind === "note" ? quarter : Math.min(600, quarter));
    const words = wordsOf(text);
    const here = wordsOf(saidBetween(lecture, from, to));
    const all = places.weigh(words);
    const right =
      isMoment &&
      from < to &&
      to <= Math.ceil(lecture.seconds) &&
      all > 0 &&
      places.weigh([...words].filter((word) => here.has(word))) >= all / 2;
    if (!right && timesShown)
      faults.push(`${name}: its words are hardly said at the time it names.`);
    return right;
  });

  const codeRight: boolean[] = [];
  for (const [index, question] of (draft.questions ?? []).entries()) {
    const answer = await answerOf(question);
    if (answer === "right" || answer === "wrong")
      codeRight.push(answer === "right");
    if (answer === "wrong")
      faults.push(`Question ${index + 1}: its code prints another option.`);
  }
  if (draft.lab) {
    const works = await labWorks(draft.lab);
    if (works) codeRight.push(works.answerPasses, works.starterFails);
    if (works && !works.answerPasses)
      faults.push("The lab's own answer does not pass its tests.");
    if (works && !works.starterFails)
      faults.push("The lab's starter files already pass its tests.");
  }

  const touched = new Set(
    passages.map(places.partOf).filter((part) => part !== null),
  );

  const rightOf = (index: number) =>
    draft.questions?.[index]!.options.filter((option) => option.isCorrect)
      .map((option) => option.text.trim().toLowerCase())
      .join("\n");
  const isNew = items.map(({ name, text }, index) => {
    const words = wordsOf(text);
    const twin = items.slice(0, index).find((one, before) => {
      const others = wordsOf(one.text);
      const both = [...words].filter((word) => others.has(word)).length;
      return (
        samePrompt(one.text, text) ||
        (Math.min(words.size, others.size) >= FEW_WORDS &&
          // The same words around other code are another question.
          rightOf(index) === rightOf(before) &&
          both / (words.size + others.size - both) >= ALIKE)
      );
    });
    if (twin) faults.push(`${name} says the same as ${twin.name}.`);
    return !twin;
  });

  return {
    scores: {
      passes: check.ok ? 1 : 0,
      moment: timesShown ? share(rightMoment) : null,
      code: share(codeRight),
      // A lab practises one thing: it need not cover the lecture.
      spread:
        passages.length > 0
          ? touched.size /
            Math.min(
              PARTS,
              // One question is not spread over a lecture.
              draft.questions
                ? Math.max(QUESTIONS, passages.length)
                : passages.length,
            )
          : null,
      repeats: share(isNew),
      short: share(
        draft.prose
          .flatMap(sentencesIn)
          .map((one) => one.trim().split(/\s+/u).length <= MOST_WORDS),
      ),
    },
    faults,
  };
}
