import assert from "node:assert/strict";
import { test } from "node:test";
import { AppError } from "../../../lib/errors.ts";
import {
  assertAnswerLimitsFit,
  mergeAnswerLimitsIntoConfiguration,
  parseAnswerLimits,
  shownAnswerLimits,
} from "./quiz.answer-limits.ts";

const merge = mergeAnswerLimitsIntoConfiguration;

await test("a new short answer without limits gets 60 and 1000", () => {
  assert.deepEqual(
    merge({
      existing: {},
      answerLimits: undefined,
      questionType: "short_answer",
      previousType: null,
    }),
    { answerLimits: { minLength: 60, maxLength: 1000 } },
  );
});

await test("a question that becomes a short answer gets 60 and 1000; one that stays keeps its limits", () => {
  assert.deepEqual(
    merge({
      existing: {},
      answerLimits: undefined,
      questionType: "short_answer",
      previousType: "single_choice",
    }).answerLimits,
    { minLength: 60, maxLength: 1000 },
  );
  assert.deepEqual(
    merge({
      existing: { answerLimits: { minLength: 80, maxLength: 500 } },
      answerLimits: undefined,
      questionType: "short_answer",
      previousType: "short_answer",
    }).answerLimits,
    { minLength: 80, maxLength: 500 },
  );
  // A legacy short answer (no stored limits) stays legacy.
  assert.equal(
    "answerLimits" in
      merge({
        existing: {},
        answerLimits: undefined,
        questionType: "short_answer",
        previousType: "short_answer",
      }),
    false,
  );
});

await test("new limits are stored beside sourceQuestionId", () => {
  assert.deepEqual(
    merge({
      existing: { sourceQuestionId: "X" },
      answerLimits: { minLength: 80, maxLength: 500 },
      questionType: "short_answer",
      previousType: "short_answer",
    }),
    { sourceQuestionId: "X", answerLimits: { minLength: 80, maxLength: 500 } },
  );
});

await test("null clears the limits, and a choice question never keeps them", () => {
  assert.deepEqual(
    merge({
      existing: {
        sourceQuestionId: "X",
        answerLimits: { minLength: 1, maxLength: 2 },
      },
      answerLimits: null,
      questionType: "short_answer",
      previousType: "short_answer",
    }),
    { sourceQuestionId: "X" },
  );
  assert.deepEqual(
    merge({
      existing: {
        sourceQuestionId: "X",
        answerLimits: { minLength: 1, maxLength: 2 },
      },
      answerLimits: undefined,
      questionType: "single_choice",
      previousType: "short_answer",
    }),
    { sourceQuestionId: "X" },
  );
});

await test("limits sent with a choice question are refused", () => {
  assert.throws(
    () =>
      assertAnswerLimitsFit("single_choice", { minLength: 0, maxLength: 10 }),
    (error: unknown) =>
      error instanceof AppError &&
      error.code === "ANSWER_LIMITS_ONLY_SHORT_ANSWER",
  );
  assert.doesNotThrow(() => assertAnswerLimitsFit("single_choice", null));
  assert.doesNotThrow(() =>
    assertAnswerLimitsFit("short_answer", { minLength: 0, maxLength: 10 }),
  );
});

await test("stored limits are read only when well formed, and only for a short answer", () => {
  for (const bad of [
    undefined,
    null,
    {},
    { minLength: "60", maxLength: 1000 },
    { minLength: 61, maxLength: 60 },
  ])
    assert.equal(parseAnswerLimits(bad), null);
  assert.deepEqual(parseAnswerLimits({ minLength: 60, maxLength: 1000 }), {
    minLength: 60,
    maxLength: 1000,
  });
  assert.equal(
    shownAnswerLimits("true_false", { minLength: 60, maxLength: 1000 }),
    null,
  );
});
