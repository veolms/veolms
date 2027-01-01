import assert from "node:assert/strict";
import { test } from "node:test";
import type { CodingContent } from "../shared/coding.suite.ts";
import { buildCheckInput } from "./check-input.ts";
import { retryDelayMs } from "./check-runner.ts";

const content = {
  entry: { file: "index.js", name: "sum" },
  tests: { format: "cases", cases: [] },
  starterFiles: [
    { path: "index.js", content: "starter" },
    { path: "page.html", content: "ro", readOnly: true },
    { path: "secret.js", content: "support", hidden: true },
  ],
} as unknown as CodingContent;

test("buildCheckInput puts the hidden support files last", () => {
  const input = buildCheckInput("function", content, [
    { path: "index.js", content: "mine" },
    { path: "secret.js", content: "tampered" },
  ]);
  assert.deepEqual(
    input.files.map((f) => [f.path, f.content]),
    [
      ["index.js", "mine"],
      ["page.html", "ro"],
      ["secret.js", "support"],
    ],
  );
});

test("retryDelayMs doubles from one minute and stops at an hour", () => {
  assert.deepEqual(
    [0, 1, 3, 6, 20].map(retryDelayMs),
    [60_000, 120_000, 480_000, 3_600_000, 3_600_000],
  );
});
