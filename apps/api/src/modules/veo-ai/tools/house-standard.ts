import {
  getHouseStandardInputSchema,
  getHouseStandardOutputSchema,
} from "@veolms/contracts";
import { NOTE_IDEA_WORD_HINT } from "@veolms/lesson-notes";
import { LAB_RULES } from "../../coding-practice/ai/coding-ai.prompt.ts";
import { MIN_TESTS } from "../gates/lab-gate.ts";
import {
  PARAGRAPH_WORD_HINT,
  WHOLE_NOTE,
  WORDS_WITHOUT_HEADING,
} from "../gates/note-gate.ts";
import {
  LONGER_BY_CHARS,
  MIN_SAME_PLACE,
  SAME_PLACE_SHARE,
} from "../gates/quiz-gate.ts";
import { WRITING_STYLE } from "../recipes/writing-style.ts";
import { defineTool } from "./registry.ts";

const sourced = (item: string) =>
  `${item} names the part of the video it comes from, source { from, to } like 12:40 to 14:05. A lecture with no transcript: only when the person asked for it, with withoutTranscript.`;
/** For every kind: the lecture's own words are the source of truth. */
const FROM_THE_LECTURE = [
  "Every fact, example and right answer is said in the lecture's transcript. Read all of it, to the end.",
  "The notes and files add what the video shows but does not say. Where they differ from the transcript, the transcript is right: tell the person.",
  "Writing for a whole course: leave out lectures that teach nothing to test (welcome, overview, setup, thank-you, announcements) and tell the person which. A single one is written when the person asks for it.",
  "What confuses learners only chooses what to stress. It never adds a fact.",
];

const STANDARDS = {
  quiz: {
    floor: [
      sourced("Each question"),
      "A single-choice question has exactly one correct option.",
      "A multiple-choice question has at least one correct option.",
      "A true/false question has exactly two options, one correct.",
      "No question repeats a question this lecture's quiz already has, published or still a draft (case, quotes and end punctuation do not count).",
    ],
    warnings: [
      "Code at the top of a file uses process.nextTick and promises together, and the question does not say whether the file is CommonJS (require) or an ES module (import): the print order differs.",
      `The right answer sits in the same place (for example option A) in more than ${SAME_PLACE_SHARE * 100}% of the single-choice questions (and in ${MIN_SAME_PLACE} or more of them).`,
      `The right option is much longer than the wrong ones (nearly twice as long, and ${LONGER_BY_CHARS} or more characters longer).`,
    ],
    guidance: [
      "Ask only about what this lecture and the lectures before it teach.",
      "Cover the lecture's main ideas before side details.",
      "At least two of every five questions make the learner use what was taught: what a small piece of code prints, which command fits a situation, what goes wrong and how to fix it. The situation or code may be new; the answer still follows from what the lecture says.",
      "Explain a difficult word in a few words where the quiz first uses it, like: a closure (a function that remembers the variables around it).",
      "Ask about the topic. Never ask what the teacher said or did, or how something went in the video.",
      "Each wrong option is a mistake a learner really makes.",
      "Each question has a short explanation of why the right answer is right.",
      "A question about code names what its answer depends on, like the Node.js version.",
    ],
  },
  note: {
    floor: [
      `${sourced("Each heading and idea at the top of the note")} Give them in sections; a note with neither has one section called "${WHOLE_NOTE}".`,
      "The note is not empty.",
      "Each code block says its language.",
    ],
    warnings: [
      `An idea has more than ${NOTE_IDEA_WORD_HINT} words.`,
      `A paragraph has more than ${PARAGRAPH_WORD_HINT} words.`,
      `More than ${WORDS_WITHOUT_HEADING} words stand without a heading.`,
    ],
    guidance: [
      "One idea at a time, in the order the lecture teaches them.",
      "Show the code first, then say what it does.",
      "Do not invent links or pictures.",
    ],
  },
  lab: {
    floor: [
      sourced("Each step (what the lab practises)"),
      "It has a problem statement, starter files, an answer and tests.",
      "The starter, the statement and the hints do not hold the whole answer.",
    ],
    warnings: [
      `It has fewer than ${MIN_TESTS} tests, or no hidden one.`,
      "It has no hint.",
    ],
    guidance: [LAB_RULES],
  },
};

/** The academy's rules for one kind of draft, and the shared writing style. */
export const getHouseStandard = defineTool({
  name: "get_house_standard",
  kind: "read",
  untrusted: false,
  door: "get_house_standard",
  ownership: { by: "none", why: "fixed house rules; no academy data" },
  input: getHouseStandardInputSchema,
  output: getHouseStandardOutputSchema,
  permission: "course.read",
  courseOf: () => null,
  run: async (_services, _actor, { kind }) => {
    const { guidance, ...rules } = STANDARDS[kind];
    return {
      kind,
      ...rules,
      guidance: [...FROM_THE_LECTURE, ...guidance],
      writingStyle: WRITING_STYLE,
    };
  },
});
