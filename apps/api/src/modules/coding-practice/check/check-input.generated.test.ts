import assert from "node:assert/strict";
import { test } from "node:test";
import type { CodingContent } from "../shared/coding.suite.ts";
import { buildCheckInput } from "./check-input.ts";
import { CheckUnavailableError } from "./check-runner.ts";
import { inProcessRunner } from "./in-process-runner.ts";

const big = {
  id: "big",
  name: "big",
  args: [],
  expected: null,
  compare: "deepEqual" as const,
  hidden: true,
  generate: { file: "gen.js", name: "make", seed: 1, size: 10 },
  answer: { value: 55 },
};
const content: CodingContent = {
  statement: "s",
  starterFiles: [
    { path: "index.js", content: "" },
    { path: "gen.js", content: "the real generator", hidden: true },
  ],
  solutionFiles: [],
  entry: { file: "index.js", name: "sum" },
  tests: { format: "cases", cases: [big] },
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

void test("a big test goes to the checker with its stored answer and the lab's own generator", () => {
  const input = buildCheckInput("function", content, [
    { path: "index.js", content: "mine" },
    { path: "gen.js", content: "a forged generator" },
  ]);
  assert.deepEqual(input.tests, { format: "cases", cases: [big] });
  assert.deepEqual(
    input.files.filter((file) => file.path === "gen.js"),
    [{ path: "gen.js", content: "the real generator", hidden: true }],
  );
  assert.equal(input.capture, undefined);
});

void test("a generator that fails is no verdict: the check did not run", async () => {
  const input = buildCheckInput("function", content, [
    { path: "index.js", content: "exports.sum = () => 55;" },
  ]);
  await assert.rejects(
    inProcessRunner.check(
      {
        ...input,
        files: input.files.map((file) =>
          file.path === "gen.js" ? { ...file, content: "" } : file,
        ),
      },
      [],
    ),
    CheckUnavailableError,
  );
});
