import assert from "node:assert/strict";
import { test } from "node:test";
import {
  compareWithLastTry,
  fellShortOfFullMarks,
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

await test("text that cleans to nothing is a blank answer", () => {
  assert.equal(
    isSameQuizAnswer(
      { selectedOptionIds: [], textResponse: "\u200B" },
      undefined,
    ),
    true,
  );
});

await test("blank agrees with the API's hasQuizAnswer", () => {
  for (const value of [
    undefined,
    { selectedOptionIds: [] },
    { selectedOptionIds: [], textResponse: "  " },
    { selectedOptionIds: [], textResponse: "\u200B" },
    { selectedOptionIds: [], textResponse: " \u2060\uFEFF " },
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

await test("below full marks counts a mostly right answer as short", () => {
  assert.equal(fellShortOfFullMarks(3, 4), true);
  assert.equal(fellShortOfFullMarks(0, 4), true);
  assert.equal(fellShortOfFullMarks(4, 4), false);
});

await test("a question worth 0 or without a mark yet is never short", () => {
  assert.equal(fellShortOfFullMarks(0, 0), false);
  assert.equal(fellShortOfFullMarks(null, 4), false);
  assert.equal(fellShortOfFullMarks(undefined, 4), false);
  assert.equal(fellShortOfFullMarks(2, undefined), false);
});
