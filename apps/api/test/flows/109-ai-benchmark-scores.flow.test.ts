/**
 * How the quality benchmark scores a draft: by checks that need no AI, by
 * running its code locked in, and by a judge (here a stand-in).
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { sampleCases } from "../ai-apps/benchmark/cases.ts";
import { readDraft } from "../ai-apps/benchmark/drafts.ts";
import {
  judgeDraft,
  judgeRequest,
  readJudgement,
} from "../ai-apps/benchmark/judge.ts";
import {
  answerOf,
  labWorks,
  runLocked,
} from "../ai-apps/benchmark/run-code.ts";
import { checkScores } from "../ai-apps/benchmark/score.ts";
import type { AppRun } from "../ai-apps/check.ts";
import { lab, note, question, type Input } from "./setup/benchmark-drafts.ts";

const ids = {
  courseId: "3f0c8a52-6a0e-4c53-9d0b-2b1d7a4f9e11",
  lessonId: "3f0c8a52-6a0e-4c53-9d0b-2b1d7a4f9e12",
};
const loop = sampleCases().find((one) => one.id === "event-loop")!;
const lecture = loop.transcripts.sample!;
const quiz = (...questions: Input[]) =>
  readDraft("quiz", { ...ids, questions });
const scored = async (draft: ReturnType<typeof readDraft>, timesShown = true) =>
  (await checkScores(draft, lecture, { timesShown })).scores;

const PORT = question(
  "On which port does the sample project Teapot listen?",
  ["4173", "3000"],
  ["8:15", "8:40"],
);
const PARSE = question(
  "How long did JSON.parse block the loop on the 212 megabyte file?",
  ["3.4 seconds", "Not at all"],
  ["37:50", "38:30"],
);

await test("an item names the right moment when its words are said there", async () => {
  assert.equal((await scored(quiz(PORT, PARSE))).moment, 1);
  const wrong = { ...PARSE, source: { from: "1:00", to: "2:00" } };
  assert.equal((await scored(quiz(PORT, wrong))).moment, 0.5);
  // The whole lecture is no moment, and neither is one after its end.
  for (const [from, to] of [
    ["0:00", "71:00"],
    ["99:00", "99:30"],
  ]) {
    const vague = { ...PORT, source: { from, to } };
    assert.equal((await scored(quiz(vague))).moment, 0);
  }
  const silent = quiz(question("Teapot?", ["4173", "1"]));
  assert.equal((await scored(silent)).moment, 0);
  // Who never saw a time cannot name one.
  assert.equal((await scored(silent, false)).moment, null);
});

await test("the checks on a draft count without its times", async () => {
  assert.equal((await scored(quiz(PORT), false)).passes, 1);
  const twoRight = {
    ...PORT,
    options: [
      { text: "4173", isCorrect: true },
      { text: "Port 4173", isCorrect: true },
    ],
  };
  const { scores, faults } = await checkScores(quiz(twoRight), lecture, {
    timesShown: true,
  });
  assert.equal(scores.passes, 0);
  assert.match(faults.join(), /Question 1/u);
});

await test("a quiz about one corner of the lecture is not spread over it", async () => {
  const other = question(
    "What is measured when the alarm goes off at 47 milliseconds?",
    ["The loop delay", "The memory"],
  );
  assert.equal((await scored(quiz(PORT, PARSE, other))).spread, 1);
  const again = question("Which port does Teapot use, 4173 or another?", [
    "Port 4173",
    "Port 80",
  ]);
  assert.equal((await scored(quiz(PORT, again, PORT))).spread, 1 / 3);
  const off = question("What is the capital of Portugal?", ["Lisbon", "Rome"]);
  assert.equal((await scored(quiz(off))).spread, 0);
});

await test("repeats and long sentences cost points", async () => {
  assert.equal((await scored(quiz(PORT, PARSE))).repeats, 1);
  const same = {
    ...PORT,
    prompt: "On which port does Teapot, the sample project, listen?",
  };
  assert.equal((await scored(quiz(PORT, same))).repeats, 0.5);

  const long = `${"very ".repeat(25)}long.`;
  const read = readDraft("note", {
    ...ids,
    ...note([{ heading: "Phases", says: [`It is short. It is ${long}`] }]),
  });
  // The heading and the first sentence are short.
  assert.equal((await scored(read)).short, 2 / 3);
});

await test("notes are read part by part", async () => {
  const read = readDraft("note", {
    ...ids,
    ...note([
      {
        heading: "The sample project",
        says: ["Teapot listens on port 4173."],
        at: ["8:15", "8:40"],
      },
      {
        heading: "What blocks",
        says: ["JSON.parse of 212 megabytes blocked for 3.4 seconds."],
        at: ["37:50", "38:30"],
      },
    ]),
  });
  assert.deepEqual(
    read.items.map((item) => [item.name, item.from, item.to]),
    [
      ["The sample project", 495, 520],
      ["What blocks", 2270, 2310],
    ],
  );
  const scores = await scored(read);
  assert.deepEqual([scores.moment, scores.code, scores.passes], [1, null, 1]);
  assert.match(read.text, /## What blocks\n\nJSON\.parse/u);
});

const ORDER = `setTimeout(() => console.log("timeout"), 0);
process.nextTick(() => console.log("tick"));
Promise.resolve().then(() => console.log("promise"));`;
const asks = (
  code: string,
  options: string[],
  words = "What does this print?",
) => question(`${words}\n\n\`\`\`js\n${code}\n\`\`\``, options);
const RIGHT = "`tick`, `promise`, then `timeout`";
const WRONG = "promise, tick, timeout";
const answer = async (input: Input) =>
  await answerOf(quiz(input).questions![0]!);

await test("code in a question is run, and what it prints is the right answer", async () => {
  assert.equal(
    await answer(
      asks(ORDER, [RIGHT, WRONG], "In a CommonJS file, what is printed?"),
    ),
    "right",
  );
  // In an ES module promises come first.
  assert.equal(
    await answer(
      asks(ORDER, [RIGHT, WRONG], "In an ES module, what is printed?"),
    ),
    "wrong",
  );
  assert.equal(
    await answer(
      asks(`import fs from "node:fs";\nconsole.log(typeof fs)`, [
        "object",
        "string",
      ]),
    ),
    "right",
  );
  // Prints what no option says; asks something else; holds no code.
  assert.equal(await answer(asks("console.log(1)", ["2", "3"])), "unclear");
  assert.equal(
    await answer(asks("console.log(1)", ["1", "2"], "Which line is slow?")),
    null,
  );
  assert.equal(await answer(PORT), null);
  // Not JavaScript.
  assert.equal(
    await answer(
      question("What is printed?\n```bash\necho 1\n```", ["1", "2"]),
    ),
    null,
  );

  const good = asks("console.log(1)", ["1", "2"]);
  const bad = asks("console.log(1)", ["2", "1"]);
  assert.equal((await scored(quiz(good, bad, PORT))).code, 0.5);
});

await test("a draft's code cannot read this computer, call out, or go on for ever", async () => {
  const run = async (code: string) => (await runLocked({ "a.cjs": code }))!;
  const read = await run(
    `for (const file of ["${process.env.HOME}/.bashrc", "/etc/passwd", "${process.cwd()}/package.json"])
       console.log(require("fs").existsSync(file));
     console.log(Object.keys(process.env).sort().join());`,
  );
  assert.equal(read.out, "false\nfalse\nfalse\nPATH,PWD\n");
  const call = await run(
    `fetch("http://127.0.0.1:5433").catch((e) => console.log(e.cause.code));`,
  );
  assert.match(call.out, /ECONNREFUSED|ENETUNREACH/u);
  const start = Date.now();
  assert.equal((await run("for (;;);")).ended, false);
  const flood = await run(`for (;;) console.log("x".repeat(1000));`);
  assert.equal(
    flood.ended,
    false,
    `exit ${flood.exitCode}, ${flood.out.length}`,
  );
  assert.ok(flood.out.length < 200_000);
  assert.ok(Date.now() - start < 15_000);
});

await test("a lab's answer must pass its tests, and its starter must not", async () => {
  const works = async (changes: Input) =>
    await labWorks(readDraft("lab", { ...ids, ...lab(changes) }).lab!);
  assert.deepEqual(await works({}), { answerPasses: true, starterFails: true });
  assert.deepEqual(
    await works({
      solutionFiles: [
        { path: "index.js", content: "module.exports = () => 1;" },
      ],
    }),
    { answerPasses: false, starterFails: true },
  );
  assert.deepEqual(
    await works({
      tests: {
        format: "script",
        source: 'test("is there", () => { require("./index"); });',
        tests: [],
      },
    }),
    { answerPasses: true, starterFails: false },
  );
  assert.deepEqual(
    await works({
      kind: "function",
      starterFiles: [{ path: "a.js", content: "function twice(n) {}" }],
      solutionFiles: [
        { path: "a.js", content: "function twice(n) { return n * 2; }" },
      ],
      entry: { file: "a.js", name: "twice" },
      tests: {
        format: "cases",
        cases: [
          { id: "one", name: "one", hidden: false, args: [1], expected: 2 },
        ],
      },
    }),
    { answerPasses: true, starterFails: true },
  );
  const read = readDraft("lab", { ...ids, ...lab() });
  assert.equal((await scored(read)).code, 1);
  assert.equal((await scored(read)).spread, null);
});

// The judge.

const two = quiz(PORT, PARSE);
const judged = (changes: Input = {}, first: Input = {}) =>
  JSON.stringify({
    items: [
      {
        item: 1,
        right: true,
        onlyOne: true,
        quote: "", // filled in below
        level: "easy",
        ...first,
      },
      { item: 2, right: false, onlyOne: true, quote: null, level: "hard" },
    ],
    ideas: 4,
    confusing: [
      { point: 1, takenUp: true },
      { point: 2, takenUp: false },
    ],
    style: 5,
    why: "Question 2 has a wrong answer.",
    ...changes,
  });
const line = lecture.lines.find((one) => one.text.includes("4173"))!.text;
const about = { draft: two, lecture, confusing: loop.confusing };

await test("the judge gets the lecture, the rules and the draft, and no hint of how it was made", () => {
  const ask = judgeRequest(about);
  assert.match(ask, /47 milliseconds/u);
  assert.match(ask, /process\.nextTick/u);
  assert.match(ask, /Question 1\n\n.*Teapot listen/u);
  assert.match(ask, /\(right\) 4173/u);
  // The house style is what it judges by.
  assert.match(ask, /No filler, no hype/u);
  assert.doesNotMatch(
    ask,
    /8:15|8:40|37:50|creator|\bway [A-D]\b|check_draft/u,
  );
});

await test("the judge's answer becomes scores, and a quote that nobody said does not count", () => {
  const read = readJudgement(
    `Here it is:\n\`\`\`json\n${judged({}, { quote: line.toUpperCase() })}\n\`\`\``,
    about,
  );
  assert.ok(typeof read === "object");
  assert.deepEqual(read.scores, {
    right: 0.5,
    onlyOne: 1,
    said: 0.5,
    ideas: 0.75,
    confusing: 0.5,
    levels: 1,
    style: 1,
  });
  const invented = readJudgement(
    judged({}, { quote: "the teapot always listens on every port you like" }),
    about,
  );
  assert.ok(typeof invented === "object");
  assert.equal(invented.scores.said, 0);

  for (const [bad, why] of [
    ["I cannot do that.", /no JSON/u],
    [judged({ ideas: 9 }), /ideas/u],
    [judged({ items: [] }), /item 1/u],
    [judged({ confusing: [{ point: 1, takenUp: true }] }), /point 2/u],
  ] as const)
    assert.match(readJudgement(bad, about) as string, why);
});

await test("a judge that answers badly is asked once more, and then not again", async () => {
  const run = (reply: string): AppRun => ({
    reply,
    tokens: { input: 10, cached: 0, output: 5 },
    costUsd: 0.5,
    turns: 1,
    error: null,
  });
  const replies = ["Hm.", judged({}, { quote: line })];
  const asked: string[] = [];
  const good = await judgeDraft(
    async ({ ask }) => {
      asked.push(ask);
      return run(replies.shift()!);
    },
    about,
    5000,
  );
  assert.equal(good.judgement?.scores.said, 0.5);
  assert.equal(good.costUsd, 1);
  assert.match(asked[1]!, /no JSON/u);

  let times = 0;
  const never = await judgeDraft(
    async () => {
      times += 1;
      return run("Hm.");
    },
    about,
    5000,
  );
  assert.deepEqual([never.judgement, times], [null, 2]);
  assert.match(never.error!, /no JSON/u);
  // An app that fails (no money left, not signed in) is not asked again.
  times = 0;
  const failed = await judgeDraft(
    async () => {
      times += 1;
      throw new Error("Not signed in.");
    },
    about,
    5000,
  );
  assert.deepEqual([failed.error, times], ["Not signed in.", 1]);
});
