import assert from "node:assert/strict";
import { test } from "node:test";
import {
  compareWithLastTry,
  isSameQuizAnswer,
  percentNeededToPass,
  tryComparisonText,
  type QuizPreviousAttempt,
} from "@veolms/contracts";
import { hasQuizAnswer } from "./quiz.grading.ts";

const last = (
  scoreObtained: number,
  scorePercentage: number,
  sameQuizVersion: boolean,
  maxScore = 20,
): QuizPreviousAttempt => ({
  attemptNumber: 1,
  scoreObtained,
  maxScore,
  scorePercentage,
  sameQuizVersion,
});

const text = (
  now: { score: number; percentage: number },
  previous: QuizPreviousAttempt,
) => tryComparisonText(compareWithLastTry(now, previous));

await test("the same options in another order are the same answer", () => {
  assert.equal(
    isSameQuizAnswer(
      { selectedOptionIds: ["a", "b"] },
      { selectedOptionIds: ["b", "a"] },
    ),
    true,
  );
  assert.equal(
    isSameQuizAnswer(
      { selectedOptionIds: ["a"] },
      { selectedOptionIds: ["a", "b"] },
    ),
    false,
  );
});

await test("written text is the same after cleaning", () => {
  assert.equal(
    isSameQuizAnswer(
      { selectedOptionIds: [], textResponse: "a\r\nb" },
      { selectedOptionIds: [], textResponse: "a\nb" },
    ),
    true,
  );
});

await test("a missing answer and a blank answer are the same", () => {
  assert.equal(isSameQuizAnswer(undefined, { selectedOptionIds: [] }), true);
});

await test("blank agrees with the API's hasQuizAnswer", () => {
  for (const value of [
    undefined,
    { selectedOptionIds: [] },
    { selectedOptionIds: [], textResponse: "  " },
    { selectedOptionIds: ["a"] },
  ]) {
    assert.equal(isSameQuizAnswer(value, undefined), !hasQuizAnswer(value));
  }
});

await test("the same quiz version compares marks", () => {
  assert.equal(
    text({ score: 20, percentage: 100 }, last(15, 75, true)),
    "+5 this try",
  );
  assert.equal(
    text({ score: 15, percentage: 75 }, last(15, 75, true)),
    "Same as your last try",
  );
  assert.equal(
    text({ score: 12.5, percentage: 62.5 }, last(15, 75, true)),
    "2.5 fewer than your last try",
  );
});

await test("another quiz version compares percentages", () => {
  assert.equal(
    text({ score: 14, percentage: 70 }, last(12, 60, false)),
    "+10% this try",
  );
  assert.equal(
    text({ score: 6.6, percentage: 33.33 }, last(12, 60, false)),
    "27% fewer than your last try",
  );
});

await test("another version never compares marks, even with the same total", () => {
  assert.equal(
    text({ score: 20, percentage: 80 }, last(15, 60, false, 25)),
    "+20% this try",
  );
});

await test("percentNeededToPass rounds up and never goes below 0", () => {
  assert.equal(percentNeededToPass(60, 70), 10);
  assert.equal(percentNeededToPass(69.5, 70), 1);
  assert.equal(percentNeededToPass(80, 70), 0);
});
