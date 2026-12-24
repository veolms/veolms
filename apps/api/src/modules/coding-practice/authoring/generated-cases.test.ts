import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CRASH_BIG,
  WRONG_BIG,
  type CheckReport,
  type CheckResult,
} from "@veolms/code-checker";
import type { CodingContent } from "../shared/coding.suite.ts";
import {
  judgeSlowRun,
  judgeSolutionRuns,
  setupProblems,
} from "./generated-cases.ts";

const small = {
  id: "small",
  name: "small",
  args: [1],
  expected: 1,
  compare: "deepEqual" as const,
  hidden: false,
};
const big = {
  id: "big",
  name: "2 million runs",
  args: [],
  expected: null,
  compare: "deepEqual" as const,
  hidden: true,
  generate: { file: "gen.js", name: "make", seed: 7, size: 100 },
};
const content: CodingContent = {
  statement: "s",
  starterFiles: [
    { path: "index.js", content: "" },
    { path: "gen.js", content: "exports.make = () => []", hidden: true },
  ],
  solutionFiles: [{ path: "index.js", content: "right" }],
  slowSolutionFiles: [{ path: "index.js", content: "slow" }],
  entry: { file: "index.js", name: "solve" },
  tests: { format: "cases", cases: [small, big] },
  hints: [],
  settings: {
    mocks: [],
    bestOnDesktop: false,
    showHiddenInputs: false,
    mode: "practice",
    timeLimitMinutes: null,
  },
  editorial: "",
};
const cases = [small, big];

const result = (id: string, over: Partial<CheckResult> = {}): CheckResult => ({
  id,
  name: id,
  hidden: id === "big",
  passed: true,
  ms: 100,
  ...(id === "big" ? { output: { value: 42 } } : {}),
  ...over,
});
const report = (...results: CheckResult[]): CheckReport => ({
  results,
  durationMs: 1,
});
const good = report(result("small"), result("big"));
const slow = report(
  result("big", { passed: false, timedOut: true, output: undefined }),
);
const one = (problems: string[], pattern: RegExp) => {
  assert.equal(problems.length, 1, problems.join(" | "));
  assert.match(problems[0]!, pattern);
  assert.match(problems[0]!, /2 million runs/);
};

void test("a well set up lab has no problem, and its answers are kept", () => {
  assert.deepEqual(setupProblems("function", content), []);
  const judged = judgeSolutionRuns(cases, good, good);
  assert.deepEqual(judged.problems, []);
  assert.deepEqual([...judged.answers], [["big", { value: 42 }]]);
  assert.deepEqual(judgeSlowRun(cases, slow), []);
});

void test("big tests need a JavaScript function lab", () => {
  one(setupProblems("node", content), /function/);
});

void test("a slow answer must be written", () => {
  for (const slowSolutionFiles of [[], [{ path: "index.js", content: " \n" }]])
    one(
      setupProblems("function", { ...content, slowSolutionFiles }),
      /slow answer/,
    );
});

void test("the generator must be one of the hidden files", () => {
  one(
    setupProblems("function", {
      ...content,
      starterFiles: [
        content.starterFiles[0]!,
        { path: "gen.js", content: "x" },
      ],
    }),
    /gen\.js.*hidden/,
  );
});

void test("your answer must pass, on every test", () => {
  one(
    judgeSolutionRuns(
      cases,
      report(
        result("small"),
        result("big", { passed: false, message: "Boom." }),
      ),
      good,
    ).problems,
    /your answer failed.*Boom/,
  );
  const short = judgeSolutionRuns(cases, report(result("big")), good);
  assert.match(short.problems[0]!, /"small".*your answer failed/);
});

void test("a generator that fails is named as the generator", () => {
  one(
    judgeSolutionRuns(
      cases,
      report(
        result("small"),
        result("big", {
          passed: false,
          broken: true,
          message: "The generator failed: make must return a list.",
        }),
      ),
      good,
    ).problems,
    /must return a list/,
  );
});

void test("your answer may use at most a third of the limit", () => {
  const near = report(result("small"), result("big", { ms: 667 }));
  one(judgeSolutionRuns(cases, good, near).problems, /667 ms.*third/);
  const fine = report(result("small"), result("big", { ms: 666 }));
  assert.deepEqual(judgeSolutionRuns(cases, fine, fine).problems, []);
});

void test("two runs must give the same answer", () => {
  const other = report(
    result("small"),
    result("big", { output: { value: 43 } }),
  );
  one(judgeSolutionRuns(cases, good, other).problems, /different answers/);
});

void test("an approximate compare needs the answer itself", () => {
  const hashed = report(
    result("small"),
    result("big", { output: { hash: "a".repeat(64) } }),
  );
  one(
    judgeSolutionRuns([small, { ...big, compare: "approx" }], hashed, hashed)
      .problems,
    /approximate/,
  );
});

void test("the slow answer must run out of time somewhere", () => {
  one(judgeSlowRun(cases, report(result("big"))), /never ran out of time/);
});

void test("the slow answer must be right, only slow", () => {
  const two = [big, { ...big, id: "other", name: "other" }];
  one(
    judgeSlowRun(
      two,
      report(
        result("big", { passed: false, message: WRONG_BIG }),
        result("other", { passed: false, timedOut: true }),
      ),
    ),
    /slow answer gave a wrong answer/,
  );
});

void test("cases the suite never reached say nothing about the slow answer", () => {
  const two = [big, { ...big, id: "other", name: "other" }];
  assert.deepEqual(
    judgeSlowRun(
      two,
      report(
        result("big", { passed: false, timedOut: true }),
        result("other", {
          passed: false,
          message: "Not run: the tests ran out of time.",
        }),
      ),
    ),
    [],
  );
});

void test("a slow answer that crashes is not called too fast", () => {
  one(
    judgeSlowRun(
      cases,
      report(result("big", { passed: false, message: CRASH_BIG })),
    ),
    /slow answer stopped with an error/,
  );
});

void test("your answer's whole run must fit in half of the suite's limit", () => {
  const long = { ...good, durationMs: 5001 };
  const judged = judgeSolutionRuns(cases, good, long);
  assert.equal(judged.problems.length, 1);
  assert.match(judged.problems[0]!, /5\.0 s.*smaller/);
  const fine = { ...good, durationMs: 5000 };
  assert.deepEqual(judgeSolutionRuns(cases, fine, fine).problems, []);
});

void test("a starter file must not import the generator", () => {
  for (const [path, code] of [
    ["index.js", 'const { make } = require("./gen");'],
    ["index.js", 'import { make } from "./gen.js";'],
    ["lib/a.js", "require('../gen.js')"],
  ] as const) {
    const starterFiles = [
      { path: "index.js", content: "" },
      content.starterFiles[1]!,
      { path, content: code },
    ];
    one(
      setupProblems("function", { ...content, starterFiles }),
      /imports gen\.js/,
    );
  }
  const starterFiles = [
    { path: "index.js", content: 'require("./general"); // gen.js' },
    content.starterFiles[1]!,
  ];
  assert.deepEqual(setupProblems("function", { ...content, starterFiles }), []);
});
