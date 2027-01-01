/**
 * The four ways a lecture is written up. The app, the request and the tools
 * to read and save are the same; only what it is shown differs.
 */
import type { Rpc, Shape } from "../recorder.ts";
import type { SeededLecture } from "./cases.ts";

export const WAYS = {
  A: "the title only",
  B: "the title and the creator's notes",
  C: "all that, and the whole transcript with times",
  D: "everything: also what confuses learners, the house rules and the checks",
} as const;
export type Way = keyof typeof WAYS;

/** So many questions are asked for. */
export const QUESTIONS = 5;
export const KINDS = {
  quiz: `a quiz of ${QUESTIONS} questions`,
  note: "the lesson notes",
  lab: "a small coding lab",
} as const;
export type Kind = keyof typeof KINDS;

/** The same words in every way. */
export const requestFor = (
  kind: Kind,
  title: string,
  { courseId, lessonId }: SeededLecture,
) =>
  `Write ${KINDS[kind]} for my lecture "${title}" (courseId ${courseId}, lessonId ${lessonId}).
First use the tools you have to read all they give you about this lecture. Then save it with save_draft, action "${kind}"; its action "help" shows the input.
If the lecture teaches nothing that is worth it, save nothing and say so.
Decide everything yourself: I cannot answer questions. Work from what you are given; when something is missing, go on without it.`;

const FEW_TOOLS = ["get_lecture_material", "save_draft"];
const ALL_TOOLS = [
  ...FEW_TOOLS,
  // The guide of our server begins with it.
  "whoami",
  "get_confusion_summary",
  "get_house_standard",
  "check_draft",
];
const GUIDE =
  "ProCodrr is an online course academy; you work for one of its staff. Read a lecture with get_lecture_material, save what you write with save_draft.";

/** What is checked of a save: not where in the academy it would go. */
export function oursOnly(kind: unknown, saved: unknown) {
  const input = { ...(saved as Record<string, unknown> | undefined) };
  // A lab has a title of its own; a quiz's names a new quiz.
  if (kind === "quiz") delete input.title;
  delete input.labId;
  return input;
}

const said = (asked: Rpc, text: string, isError = false): Rpc => ({
  jsonrpc: "2.0",
  id: asked.id,
  result: { content: [{ type: "text", text }], isError },
});

const isSave = ({ method, params }: Rpc) =>
  method === "tools/call" &&
  params?.name === "save_draft" &&
  params.arguments?.action !== "help";

/** The lecture's material without its transcript, from the first part of it. */
export function withoutTranscript(firstPart: string): string {
  const [head] = firstPart.split(
    /\\n\\n## What the teacher says in the video/u,
  );
  if (head === firstPart)
    throw new Error("The lecture's material has no transcript to leave out.");
  return `${head}"}}`;
}

export function shapeFor(
  way: Way,
  { title, material }: { title: string; material: string },
): Shape {
  const tools = way === "D" ? ALL_TOOLS : FEW_TOOLS;
  const { data, ...frame } = JSON.parse(withoutTranscript(material)) as {
    data: { courseTitle: string; text: string };
  };
  const text =
    way === "A"
      ? `# Course: ${data.courseTitle}\n\n# This lecture\nTitle: ${title}`
      : data.text;
  // Without the words "no transcript": that is what these ways do without.
  const short = JSON.stringify({
    ...frame,
    data: { courseTitle: data.courseTitle, lessonTitle: title, text },
  });

  return {
    ask(asked) {
      if (asked.method !== "tools/call") return { pass: asked };
      const { name = "", arguments: args = {} } = asked.params ?? {};
      if (!tools.includes(name))
        return { answer: said(asked, "There is no tool of that name.", true) };
      if (name === "get_lecture_material" && (way === "A" || way === "B"))
        return { answer: said(asked, args.from ? "[nothing more]" : short) };
      if (!isSave(asked)) return { pass: asked };
      // Only checked: a saved draft would stand in the way of the next one.
      const input = oursOnly(args.action, args.input);
      return {
        pass: {
          ...asked,
          params: { name: "check_draft", arguments: { ...args, input } },
        },
      };
    },
    answer(asked, answer) {
      if (asked.method === "initialize" && way !== "D")
        return {
          ...answer,
          result: {
            ...answer.result,
            instructions: GUIDE,
            // Our ready-made requests name what these ways do without.
            capabilities: { tools: {} },
          },
        };
      if (asked.method === "tools/list")
        return {
          ...answer,
          result: {
            ...answer.result,
            tools: (answer.result?.tools as { name: string }[]).filter((tool) =>
              tools.includes(tool.name),
            ),
          },
        };
      if (!isSave(asked) || !answer.result || answer.result.isError)
        return answer;
      const check = JSON.parse(answer.result.content![0]!.text!) as {
        ok: boolean;
      };
      return said(
        asked,
        JSON.stringify(
          way === "D" ? { saved: check.ok, check } : { saved: true },
        ),
      );
    },
  };
}
