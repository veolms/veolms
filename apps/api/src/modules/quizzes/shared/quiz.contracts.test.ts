import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createQuizQuestionRequestSchema,
  createQuizRequestSchema,
  updateQuizQuestionRequestSchema,
  updateQuizRequestSchema,
} from "@veolms/contracts";

const singleChoice = {
  questionType: "single_choice",
  prompt: "Which keyword declares a constant?",
  points: 1,
  options: [
    { text: "const", isCorrect: true },
    { text: "let", isCorrect: false },
    { text: "var", isCorrect: false },
  ],
};
const shortAnswer = {
  questionType: "short_answer",
  prompt: "Explain closures in your own words.",
  points: 2,
  options: [],
};

await test("importance is a whole number from 1 to 5, or null, on every request that takes it", () => {
  const cases = [
    {
      name: "createQuizQuestionRequestSchema",
      schema: createQuizQuestionRequestSchema,
      base: singleChoice,
    },
    {
      name: "updateQuizQuestionRequestSchema",
      schema: updateQuizQuestionRequestSchema,
      base: {},
    },
    {
      name: "createQuizRequestSchema",
      schema: createQuizRequestSchema,
      base: { title: "Quick check" },
    },
    {
      name: "updateQuizRequestSchema",
      schema: updateQuizRequestSchema,
      base: {},
    },
  ] as const;
  for (const { name, schema, base } of cases) {
    for (const importance of [1, 5, null])
      assert.ok(
        schema.safeParse({ ...base, importance }).success,
        `${name} takes importance ${String(importance)}`,
      );
    assert.ok(schema.safeParse(base).success, `${name} takes no importance`);
    for (const importance of [0, 6, 2.5, "3"])
      assert.equal(
        schema.safeParse({ ...base, importance }).success,
        false,
        `${name} refuses importance ${JSON.stringify(importance)}`,
      );
  }
});

await test("answer limits on a question request are checked", () => {
  for (const answerLimits of [{ minLength: 60, maxLength: 1000 }, null])
    assert.ok(
      createQuizQuestionRequestSchema.safeParse({
        ...shortAnswer,
        answerLimits,
      }).success,
      `takes answerLimits ${JSON.stringify(answerLimits)}`,
    );
  for (const answerLimits of [
    { minLength: 61, maxLength: 60 },
    { minLength: 0, maxLength: 2001 },
  ])
    assert.equal(
      createQuizQuestionRequestSchema.safeParse({
        ...shortAnswer,
        answerLimits,
      }).success,
      false,
      `refuses answerLimits ${JSON.stringify(answerLimits)}`,
    );
});
