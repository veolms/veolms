import assert from "node:assert/strict";
import { test } from "node:test";
import type { CodingTests } from "@veolms/contracts";
import {
  clientTests,
  expectedTests,
  learnerSupportFiles,
  learnerTests,
  withoutAnswers,
} from "./coding.suite.ts";

const small = {
  id: "small",
  name: "small",
  args: [[1]],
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
  generate: { file: "gen.js", name: "make", seed: 7, size: 2_000_000 },
  answer: { value: 42 },
};
const tests: CodingTests = { format: "cases", cases: [small, big] };
const script: CodingTests = {
  format: "script",
  source: "test('a', () => {})",
  tests: [{ id: "a", name: "a", hidden: false }],
};

void test("the server's tests include generated cases; the client's report does not", () => {
  assert.deepEqual(
    expectedTests(tests).map((item) => item.id),
    ["small", "big"],
  );
  assert.deepEqual(
    clientTests(tests).map((item) => item.id),
    ["small"],
  );
  assert.deepEqual(clientTests(script), expectedTests(script));
});

void test("a learner gets no generated case, only its id and name", () => {
  const sent = learnerTests(tests);
  assert.deepEqual(sent, {
    tests: { format: "cases", cases: [small] },
    serverCases: [{ id: "big", name: "2 million runs" }],
  });
  assert.doesNotMatch(JSON.stringify(sent), /answer|gen\.js|2000000/);
});

void test("without generated cases there is no serverCases key (older extensions parse strictly)", () => {
  const plain: CodingTests = { format: "cases", cases: [small] };
  assert.deepEqual(learnerTests(plain), { tests: plain });
  assert.deepEqual(learnerTests(script), { tests: script });
});

void test("staff see a generated case but never its answer", () => {
  const seen = withoutAnswers(tests);
  assert.equal(seen.format, "cases");
  if (seen.format !== "cases") return;
  assert.deepEqual(seen.cases[1]!.generate, big.generate);
  assert.equal("answer" in seen.cases[1]!, false);
  assert.deepEqual(withoutAnswers(script), script);
});

void test("the generator's source is not among a learner's support files", () => {
  const hidden = (path: string) => ({ path, content: "x", hidden: true });
  const starterFiles = [
    { path: "index.js", content: "" },
    hidden("gen.js"),
    hidden("helper.js"),
  ];
  assert.deepEqual(learnerSupportFiles({ starterFiles, tests }), [
    hidden("helper.js"),
  ]);
  assert.deepEqual(learnerSupportFiles({ starterFiles, tests: script }), [
    hidden("gen.js"),
    hidden("helper.js"),
  ]);
});
