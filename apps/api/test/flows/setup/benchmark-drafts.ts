/** Drafts as an AI app would save them, for the tests of the benchmark. */
export type Input = Record<string, unknown>;

export const question = (
  prompt: string,
  [right, ...wrong]: string[],
  [from, to]: string[] = [],
  explanation = "",
): Input => ({
  questionType: "single_choice",
  prompt,
  points: 1,
  explanation,
  options: [
    ...wrong.map((text) => ({ text, isCorrect: false })),
    { text: right, isCorrect: true },
  ],
  ...(from ? { source: { from, to } } : {}),
});

const text = (value: string) => [{ type: "text", text: value, marks: [] }];
const slug = (value: string) =>
  (value.toLowerCase().match(/[a-z0-9]+/gu) ?? []).join("-");
export const note = (
  parts: { heading: string; says: string[]; at?: string[] }[],
): Input => ({
  doc: {
    schemaVersion: 1,
    blocks: parts.flatMap(({ heading, says }) => [
      {
        type: "heading",
        level: 2,
        id: slug(heading),
        toggle: false,
        content: text(heading),
      },
      ...says.map((one) => ({ type: "paragraph", content: text(one) })),
    ]),
  },
  sections: parts.flatMap(({ heading, at }) =>
    at ? [{ heading, source: { from: at[0], to: at[1] } }] : [],
  ),
});

export const lab = (changes: Input = {}): Input => ({
  title: "Wait a little",
  kind: "node",
  difficulty: "easy",
  estimatedMinutes: 10,
  topics: ["Timers"],
  statement: "Write `wait(ms)`: a promise that is done after that long.",
  starterFiles: [
    { path: "index.js", content: "module.exports = (ms) => {\n};" },
  ],
  solutionFiles: [
    {
      path: "index.js",
      content:
        "module.exports = (ms) => new Promise((done) => setTimeout(done, ms));",
    },
  ],
  entry: { file: "index.js" },
  tests: {
    format: "script",
    source:
      'test("a promise", () => { expect(require("./index")(1) instanceof Promise).toBe(true); });\ntest("ends", async () => { await require("./index")(1); });\ntest.hidden("a promise", async () => { await require("./index")(0); });',
    tests: [],
  },
  hints: [{ id: "h1", body: "Which function starts a timer?" }],
  editorial: "The timer ends the promise.",
  steps: [
    { name: "Wait with setTimeout", source: { from: "0:30", to: "1:30" } },
  ],
  ...changes,
});
