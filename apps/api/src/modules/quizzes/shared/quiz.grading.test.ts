import assert from "node:assert/strict";
import { test } from "node:test";
import { gradeQuizQuestion } from "./quiz.grading.ts";

const limits = { minLength: 60, maxLength: 1000 };

function gradeWritten(
  textResponse: string,
  answerLimits: { minLength: number; maxLength: number } | null = limits,
) {
  return gradeQuizQuestion({
    questionType: "short_answer",
    points: 3,
    textResponse,
    answerLimits,
  });
}

await test("a short answer below its minimum earns nothing", () => {
  assert.deepEqual(gradeWritten("a".repeat(59)), {
    isCorrect: false,
    pointsAwarded: 0,
  });
});

await test("a short answer at its minimum or at its maximum earns its points", () => {
  assert.deepEqual(gradeWritten("a".repeat(60)), {
    isCorrect: true,
    pointsAwarded: 3,
  });
  assert.deepEqual(gradeWritten("a".repeat(1000)), {
    isCorrect: true,
    pointsAwarded: 3,
  });
});

await test("a short answer over its maximum earns nothing", () => {
  assert.deepEqual(gradeWritten("a".repeat(1001)), {
    isCorrect: false,
    pointsAwarded: 0,
  });
});

await test("a question with no stored limits keeps today's rule", () => {
  assert.deepEqual(gradeWritten("ten chars!", null), {
    isCorrect: true,
    pointsAwarded: 3,
  });
  assert.deepEqual(gradeWritten("   ", null), {
    isCorrect: false,
    pointsAwarded: 0,
  });
});

await test("choice grading is unchanged", () => {
  const choice = {
    questionType: "single_choice",
    points: 2,
    correctOptionIds: ["right"],
  };
  assert.deepEqual(
    gradeQuizQuestion({ ...choice, selectedOptionIds: ["right"] }),
    { isCorrect: true, pointsAwarded: 2 },
  );
  assert.deepEqual(
    gradeQuizQuestion({ ...choice, selectedOptionIds: ["wrong"] }),
    { isCorrect: false, pointsAwarded: 0 },
  );
});
