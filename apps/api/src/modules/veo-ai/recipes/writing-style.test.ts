import assert from "node:assert/strict";
import { test } from "node:test";

import { CODING_AI_SYSTEM } from "../../coding-practice/ai/coding-ai.prompt.ts";
import { QUIZ_AI_SYSTEM } from "../../question-ai/quiz-ai.prompt.ts";
import { WRITING_STYLE, withWritingStyle } from "./writing-style.ts";

await test("the writing style holds the five plain-writing rules", () => {
  for (const rule of [
    "answer first",
    "one idea",
    "plain words",
    "numbered list",
    "no filler",
  ])
    assert.match(WRITING_STYLE.toLowerCase(), new RegExp(rule));
});

await test("the style goes after the instructions and leaves their start alone", () => {
  const joined = withWritingStyle("You write X.");
  assert.ok(joined.startsWith("You write X."));
  assert.ok(joined.endsWith(WRITING_STYLE));
});

await test("quiz and coding writers both end with the shared style", () => {
  assert.ok(QUIZ_AI_SYSTEM.startsWith("You write quiz questions"));
  assert.ok(QUIZ_AI_SYSTEM.endsWith(WRITING_STYLE));
  assert.ok(CODING_AI_SYSTEM.startsWith("You write coding practice questions"));
  assert.ok(CODING_AI_SYSTEM.endsWith(WRITING_STYLE));
});
