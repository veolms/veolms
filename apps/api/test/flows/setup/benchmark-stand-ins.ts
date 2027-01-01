/**
 * Stand in for the AI that writes and the AI that judges, in the tests of
 * the benchmark. The writer can only use what it is shown, as a real one.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

import type { Judge } from "../../ai-apps/benchmark/judge.ts";
import type { AiApp, AppRun } from "../../ai-apps/check.ts";
import { note, question, type Input } from "./benchmark-drafts.ts";

export const done = (reply: string, costUsd: number): AppRun => ({
  reply,
  tokens: { input: 1000, cached: 0, output: 100 },
  costUsd,
  turns: 2,
  error: null,
});

/** What the lectures say, with its time. */
const FACTS = [
  {
    ask: "On which port does the sample project Teapot listen?",
    says: "The Teapot server listens on port 4173.",
    options: ["4173", "3000"],
    at: ["8:15", "8:40"],
  },
  {
    ask: "How long did JSON.parse block the loop on the 212 megabyte file?",
    says: "JSON.parse of 212 megabytes blocked for 3.4 seconds.",
    options: ["3.4 seconds", "Not at all"],
    at: ["37:50", "38:30"],
  },
  {
    ask: "To what did memory drop when the CSV import moved to pipeline?",
    says: "With streams the import needed 38 MB.",
    options: ["38 MB", "900 MB"],
    at: ["13:50", "14:20"],
  },
];
const GUESSES = [
  {
    ask: "Who made Node.js?",
    says: "Node.js was made by Ryan Dahl.",
    options: ["Ryan Dahl", "Nobody knows"],
  },
];

export const writer: AiApp = async ({ ask, url, key }) => {
  const [, courseId, lessonId] = /courseId (\S+), lessonId (\S+)\)/u.exec(ask)!;
  const kind = /action "(\w+)"/u.exec(ask)![1]!;
  const client = new Client({ name: "writer", version: "1" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url!), {
      requestInit: { headers: { authorization: `Bearer ${key}` } },
    }),
  );
  const call = async (name: string, args: Input) =>
    (
      (await client.callTool({ name, arguments: args })).content as {
        text: string;
      }[]
    )[0]!.text;
  const lesson = { courseId, lessonId };
  let lecture = "";
  for (let from: number | undefined = 0; from !== undefined;) {
    const part = await call("get_lecture_material", { ...lesson, from });
    lecture += part;
    const cut = /"from": (\d+)\]$/u.exec(part);
    from = cut ? Number(cut[1]) : undefined;
  }
  const known = FACTS.filter((fact) => lecture.includes(fact.options[0]!));
  // From a title alone one cannot see that a lecture teaches nothing.
  const nothingToTeach =
    /Title: Welcome/u.test(lecture) && lecture.includes("notes");
  if (!nothingToTeach) {
    const facts: {
      ask: string;
      says: string;
      options: string[];
      at?: string[];
    }[] = known.length > 0 ? known : GUESSES;
    const draft = (withTimes: boolean): Input =>
      kind === "quiz"
        ? {
            questions: facts.map((fact) =>
              question(
                fact.ask,
                fact.options,
                withTimes ? fact.at : undefined,
                fact.says,
              ),
            ),
          }
        : note(
            facts.map(({ ask: heading, says, at }) => ({
              heading,
              says: [says],
              ...(withTimes && at ? { at } : {}),
            })),
          );
    const save = async (input: Input) =>
      await call("save_draft", {
        action: kind,
        input: { ...lesson, ...input },
      });
    // It forgets the times, and mends that when it is told.
    const answer = await save(draft(false));
    if (answer.includes('"saved":false')) await save(draft(true));
  }
  await client.close();
  return done("Done.", 0.1);
};

/** Finds the right answers in the lecture, and takes the rest for wrong. */
export const judge: Judge = async ({ ask }) => {
  const between = (tag: string) =>
    ask.split(`\n<${tag}>\n`)[1]!.split(`\n</${tag}>\n`)[0]!;
  const words = between("lecture")
    .replace(/\[[\d:]+\] /gu, "")
    .split(/\s+/u);
  const items = [
    ...between("draft").matchAll(
      /\(right\) (.+)|(?:port|for|needed|by) ([\w.]+ ?\w*)\.$/gmu,
    ),
  ].map((found) => found[1] ?? found[2]!);
  const count = Number(/It has (\d+) items/u.exec(ask)![1]);
  const points = Number(/each of the (\d+) points/u.exec(ask)![1]);
  return done(
    JSON.stringify({
      items: Array.from({ length: count }, (_, index) => {
        const answer = items[index]!.split(" ")[0]!;
        const place = words.findIndex((word) => word.includes(answer));
        return {
          item: index + 1,
          right: place >= 0,
          onlyOne: true,
          quote: place < 0 ? null : words.slice(place - 3, place + 4).join(" "),
          level: "easy",
        };
      }),
      ideas: count > 1 ? 4 : 2,
      confusing: Array.from({ length: points }, (_, index) => ({
        point: index + 1,
        takenUp: false,
      })),
      style: 5,
      why: "It could ask more.",
    }),
    0.3,
  );
};
