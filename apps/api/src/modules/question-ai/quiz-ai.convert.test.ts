import assert from "node:assert/strict";
import { test } from "node:test";
import { convertQuestion } from "./quiz-ai.convert.ts";
import { QUIZ_AI_OUTPUT_SCHEMA, QUIZ_AI_SYSTEM } from "./quiz-ai.prompt.ts";

const rawQuestion = {
  type: "single_choice",
  prompt: "Which keyword declares a constant?",
  explanation: "const cannot be reassigned.",
  options: [
    { text: "const", correct: true },
    { text: "let", correct: false },
    { text: "var", correct: false },
  ],
};

function importanceOf(importance?: unknown) {
  const raw =
    importance === undefined ? rawQuestion : { ...rawQuestion, importance };
  const result = convertQuestion(raw, ["single_choice"], 0);
  assert.ok("question" in result, "the question converts");
  return result.question.importance;
}

function categoryOf(category?: unknown) {
  const raw =
    category === undefined ? rawQuestion : { ...rawQuestion, category };
  const result = convertQuestion(raw, ["single_choice"], 0);
  assert.ok("question" in result, "the question converts");
  return result.question.category;
}

await test("the AI's answer gives no importance, even when it sends one", () => {
  assert.equal(importanceOf(4), null);
  assert.equal(importanceOf(), null);
});

await test("the AI's suggested category is kept; anything else leaves the question without one", () => {
  for (const category of ["core", "important", "optional"])
    assert.equal(categoryOf(category), category);
  assert.equal(categoryOf("Must know"), null);
  assert.equal(categoryOf("interview"), null);
  assert.equal(categoryOf(4), null);
  assert.equal(categoryOf(), null);
});

await test("the AI is not asked for importance", () => {
  const required: readonly string[] =
    QUIZ_AI_OUTPUT_SCHEMA.properties.questions.items.required;
  assert.ok(!required.includes("importance"));
  assert.ok(QUIZ_AI_SYSTEM.startsWith("You write quiz questions"));
});

await test("the AI is asked for a category on every question", () => {
  const required: readonly string[] =
    QUIZ_AI_OUTPUT_SCHEMA.properties.questions.items.required;
  assert.ok(required.includes("category"));
});
