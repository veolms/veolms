import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import {
  setCodeCheckRunnerForTests,
  type CodeCheckRunner,
} from "../check/check-runner.ts";
import { inProcessRunner } from "../check/in-process-runner.ts";
import { trustRunner } from "../check/trust-runner.ts";
import type { CodingContent } from "../shared/coding.suite.ts";
import { answerBigTests, publishProblems } from "./authoring.service.ts";

// Real runs on the real checker: no database is touched.
const use = (runner: CodeCheckRunner) => setCodeCheckRunnerForTests(runner);
before(() => use(inProcessRunner));
after(() => setCodeCheckRunnerForTests(null));

// Right answers: the number of pairs that add up to 0 in 0..n-1 and its negatives.
const FAST = `exports.pairs = (list) => {
  const seen = new Set(); let found = 0;
  for (const n of list) { if (seen.has(-n)) found += 1; seen.add(n); }
  return found;
};`;
const SLOW = `exports.pairs = (list) => {
  let found = 0;
  for (let i = 0; i < list.length; i++)
    for (let j = 0; j < i; j++) if (list[i] === -list[j]) found += 1;
  return found;
};`;
const GEN = `exports.make = (seed, size) =>
  [Array.from({ length: size }, (_, i) => (i % 2 ? -i + 1 : i))];`;

const content = (slow: string, size = 100_000): CodingContent => ({
  statement: "s",
  starterFiles: [
    { path: "index.js", content: "" },
    { path: "gen.js", content: GEN, hidden: true },
  ],
  solutionFiles: [{ path: "index.js", content: FAST }],
  slowSolutionFiles: [{ path: "index.js", content: slow }],
  entry: { file: "index.js", name: "pairs" },
  tests: {
    format: "cases",
    cases: [
      {
        id: "big",
        name: "many numbers",
        args: [],
        expected: null,
        compare: "deepEqual",
        hidden: true,
        generate: { file: "gen.js", name: "make", seed: 1, size },
        // Sent by the author: thrown away and worked out again.
        answer: { value: -1 },
      },
    ],
  },
  hints: [],
  settings: {
    mocks: [],
    bestOnDesktop: false,
    showHiddenInputs: false,
    mode: "practice",
    timeLimitMinutes: null,
  },
  editorial: "",
});

const refused = (pattern: RegExp) => ({ statusCode: 400, message: pattern });

void test("publishing works out the answer of a big test", async () => {
  const done = await answerBigTests("function", content(SLOW));
  assert.equal(done.tests.format, "cases");
  if (done.tests.format !== "cases") return;
  assert.deepEqual(done.tests.cases[0]!.answer, { value: 50_000 });
});

void test("publishing is refused when the slow answer is fast enough", async () => {
  await assert.rejects(
    answerBigTests("function", content(FAST, 1_000)),
    refused(/never ran out of time/),
  );
});

void test("publishing is refused when the slow answer is wrong", async () => {
  await assert.rejects(
    answerBigTests("function", content("exports.pairs = () => 0;", 1_000)),
    refused(/slow answer gave a wrong answer/),
  );
});

void test("a server that runs no code cannot publish a big test", async () => {
  use(trustRunner);
  await assert.rejects(
    answerBigTests("function", content(SLOW)),
    refused(/does not run lab code/),
  );
  use(inProcessRunner);
});

void test("a lab whose tests are all big is told to add a normal one", () => {
  assert.match(
    publishProblems("function", content(SLOW)).join(" "),
    /normal test the learner can see/,
  );
});
