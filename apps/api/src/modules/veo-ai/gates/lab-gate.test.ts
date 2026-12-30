import assert from "node:assert/strict";
import { test } from "node:test";
import { checkLabDraft, type LabDraft } from "./lab-gate.ts";

const lines = [{ from: 0, to: 600, text: "Arrays" }];
const answer =
  "function sum(list) {\n  return list.reduce((a, b) => a + b, 0);\n}";
const testCase = (id: string, hidden = false) => ({
  id,
  name: id,
  args: [[1, 2]],
  expected: 3,
  compare: "deepEqual" as const,
  hidden,
});
const lab = (over: Partial<LabDraft> = {}): LabDraft => ({
  kind: "function",
  statement: "Add the numbers.",
  starterFiles: [
    { path: "index.js", content: "function sum(list) {\n  // TODO\n}" },
  ],
  solutionFiles: [{ path: "index.js", content: answer }],
  entry: { file: "index.js", name: "sum" },
  tests: {
    format: "cases",
    cases: [testCase("one"), testCase("two"), testCase("three", true)],
  },
  hints: [{ id: "h1", body: "Use reduce.", unlockAfterFailedSubmits: 0 }],
  editorial: "",
  steps: [{ name: "Adding a list", source: { from: "1:00", to: "2:00" } }],
  ...over,
});
const errors = (over: Partial<LabDraft>) =>
  checkLabDraft(lab(over), lines).errors.map((issue) => issue.message);
const warnings = (over: Partial<LabDraft>) =>
  checkLabDraft(lab(over), lines).warnings.map((issue) => issue.message);

await test("a complete lab passes", () => {
  assert.deepEqual(checkLabDraft(lab(), lines), {
    ok: true,
    errors: [],
    warnings: [],
  });
});

await test("what the editor would not publish, or gives the answer away, is an error", () => {
  assert.match(errors({ statement: " " })[0]!, /problem statement/u);
  assert.match(
    errors({ tests: { format: "cases", cases: [] } })[0]!,
    /no tests/iu,
  );
  assert.match(errors({ solutionFiles: [] })[0]!, /answer/u);
  assert.match(
    errors({ starterFiles: lab().solutionFiles })[0]!,
    /starter .*already/iu,
  );
  assert.match(
    errors({
      starterFiles: lab().solutionFiles.map((file) => ({
        ...file,
        readOnly: true,
      })),
    }).join(),
    /starter .*already/iu,
  );
  // One space inside a text is the whole exercise here.
  const says = (text: string) => [
    { path: "index.js", content: `const sum = () => "${text}";` },
  ];
  assert.deepEqual(
    errors({
      starterFiles: says("hello world"),
      solutionFiles: says("helloworld"),
    }),
    [],
  );
  assert.match(
    errors({
      hints: [
        {
          id: "h1",
          body: `Write this:\n${answer.replaceAll("\n", "\n    ")}`,
          unlockAfterFailedSubmits: 0,
        },
      ],
    })[0]!,
    /Hint 1/u,
  );
  assert.match(errors({ statement: `Copy: ${answer}` })[0]!, /statement/u);
  assert.match(errors({ steps: [] })[0]!, /part of the video/u);
});

await test("few tests, none hidden and no hint are warned about", () => {
  assert.equal(
    warnings({
      hints: [],
      tests: { format: "cases", cases: [testCase("one")] },
    }).length,
    3,
  );
});

await test("a given file is no answer, even when the statement quotes it", () => {
  const given = {
    path: "data.js",
    content: "export const prices = [12, 40, 7, 19];",
  };
  const found = errors({
    statement: `You get this list: ${given.content}`,
    starterFiles: [...lab().starterFiles, given],
    solutionFiles: [...lab().solutionFiles, given],
  });
  assert.deepEqual(found, []);
});
