/** A draft an app saved, as the scores, the judge and a person read it. */
import {
  saveLabDraftInputSchema,
  checkNoteInputSchema,
  saveQuizDraftInputSchema,
  type CheckLabInput,
  type CheckNoteInput,
  type CheckQuizInput,
  type DraftSource,
} from "@veolms/contracts";
import {
  inlineText,
  notePlainText,
  noteToMarkdown,
} from "@veolms/lesson-notes";

import { secondsOf } from "../../../src/modules/veo-ai/context/transcript.ts";
import type { Kind } from "./ways.ts";

export type Question = CheckQuizInput["questions"][number];

export interface DraftItem {
  name: string;
  /** All of its words. */
  text: string;
  /** Its part of the video in seconds; null when it names none. */
  from: number | null;
  to: number | null;
}

export interface Draft {
  kind: Kind;
  items: DraftItem[];
  /** Pieces that can each be about another part of the lecture. */
  passages: string[];
  /** What a learner reads, for the length of its sentences. */
  prose: string[];
  /** The whole draft to read, in Markdown, without its times. */
  text: string;
  questions?: Question[];
  note?: CheckNoteInput;
  lab?: CheckLabInput;
}

const at = (source: DraftSource | undefined) => ({
  from: source ? secondsOf(source.from) : null,
  to: source ? secondsOf(source.to) : null,
});

function readQuiz({ questions }: CheckQuizInput): Draft {
  const items = questions.map((one, index) => ({
    name: `Question ${index + 1}`,
    text: [
      one.prompt,
      // The wrong options are not the lecture's words.
      ...one.options.filter((option) => option.isCorrect).map((o) => o.text),
      one.explanation ?? "",
    ].join("\n"),
    ...at(one.source),
  }));
  return {
    kind: "quiz",
    items,
    passages: items.map((item) => item.text),
    prose: questions.flatMap((one) => [
      one.prompt,
      ...one.options.map((option) => option.text),
      one.explanation ?? "",
    ]),
    text: questions
      .map((one, index) =>
        [
          `### Question ${index + 1}`,
          one.prompt,
          one.options
            .map((o) => `- (${o.isCorrect ? "right" : "wrong"}) ${o.text}`)
            .join("\n"),
          one.explanation ? `Explanation: ${one.explanation}` : "",
        ]
          .filter(Boolean)
          .join("\n\n"),
      )
      .join("\n\n"),
    questions,
  };
}

function readNote(note: CheckNoteInput): Draft {
  const { blocks } = note.doc;
  const parts: { name: string; blocks: typeof blocks }[] = [];
  for (const block of blocks) {
    const heading =
      block.type === "heading"
        ? inlineText(block.content).trim()
        : block.type === "idea"
          ? inlineText(block.question).trim()
          : null;
    if (heading !== null) parts.push({ name: heading, blocks: [block] });
    else if (parts.length > 0) parts.at(-1)!.blocks.push(block);
    else parts.push({ name: "The note", blocks: [block] });
  }
  // Two parts of the same name take two sections, in order.
  const left = [...note.sections];
  const items = parts.map(({ name, blocks: own }) => {
    const found = left.findIndex((one) => one.heading.trim() === name);
    return {
      name,
      text: notePlainText({ schemaVersion: 1, blocks: own }),
      ...at(found < 0 ? undefined : left.splice(found, 1)[0]!.source),
    };
  });
  const lines = notePlainText(note.doc).split("\n").filter(Boolean);
  return {
    kind: "note",
    items,
    passages: lines,
    prose: lines,
    text: noteToMarkdown(note.doc, { tryIt: () => null, quiz: () => null }),
    note,
  };
}

const files = (all: CheckLabInput["starterFiles"]) =>
  all
    .map((file) => `File ${file.path}:\n\n\`\`\`js\n${file.content}\n\`\`\``)
    .join("\n\n");

function readLab(lab: CheckLabInput): Draft {
  const steps = lab.steps.length > 0 ? lab.steps : [{ name: lab.title }];
  return {
    kind: "lab",
    items: steps.map((step) => ({
      name: step.name,
      text: steps.length > 1 ? step.name : `${step.name}\n${lab.statement}`,
      ...at("source" in step ? step.source : undefined),
    })),
    passages: [],
    prose: [
      lab.title,
      lab.statement,
      ...lab.hints.map((hint) => hint.body),
      lab.editorial,
    ],
    text: [
      `### ${lab.title}`,
      `Level: ${lab.difficulty}, about ${lab.estimatedMinutes} minutes`,
      `Practises: ${steps.map((step) => step.name).join("; ")}`,
      lab.statement,
      "#### Starter files",
      files(lab.starterFiles),
      "#### Answer",
      files(lab.solutionFiles),
      "#### Tests",
      `\`\`\`js\n${lab.tests.format === "script" ? lab.tests.source : JSON.stringify(lab.tests.cases, null, 2)}\n\`\`\``,
      "#### Hints",
      lab.hints.map((hint) => `- ${hint.body}`).join("\n"),
      "#### How the answer works",
      lab.editorial,
    ].join("\n\n"),
    lab,
  };
}

/** Throws when our server would not take it either. */
export function readDraft(kind: Kind, input: Record<string, unknown>): Draft {
  if (kind === "quiz") return readQuiz(saveQuizDraftInputSchema.parse(input));
  if (kind === "note") return readNote(checkNoteInputSchema.parse(input));
  return readLab(saveLabDraftInputSchema.parse(input));
}
