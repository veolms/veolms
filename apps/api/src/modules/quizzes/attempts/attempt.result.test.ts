import assert from "node:assert/strict";
import { test } from "node:test";
import { quizResultSchema } from "@veolms/contracts";
import { presentAttemptResult } from "./attempt.result.ts";

const ids = {
  attempt: "00000000-0000-4000-8000-000000000201",
  choice: "00000000-0000-4000-8000-000000000210",
  blank: "00000000-0000-4000-8000-000000000211",
  short: "00000000-0000-4000-8000-000000000212",
  right: "00000000-0000-4000-8000-000000000220",
};

const limits = { minLength: 60, maxLength: 1000 };

function present(
  answers: Parameters<typeof presentAttemptResult>[0]["answers"],
) {
  return presentAttemptResult({
    attempt: {
      id: ids.attempt,
      attempt_number: 1,
      status: "graded",
      score_obtained: 1,
      max_score: 4,
      score_percentage: 25,
      is_passed: false,
    },
    assignment: {
      feedback_mode: "after_submit",
      pass_percentage: "70.00",
      max_attempts: 1,
      available_until: null,
    },
    scope: { includeFeedback: true, revealAnswers: true },
    questions: [
      {
        id: ids.choice,
        question_type: "single_choice",
        points: 1,
        prompt: "Pick one",
        explanation: null,
        category: "core",
      },
      {
        id: ids.blank,
        question_type: "single_choice",
        points: 1,
        prompt: "Left blank",
        explanation: null,
        category: "important",
      },
      {
        id: ids.short,
        question_type: "short_answer",
        points: 2,
        prompt: "Explain",
        explanation: null,
        answer_limits: limits,
      },
    ],
    options: [
      {
        id: ids.right,
        question_id: ids.choice,
        option_text: "Right",
        is_correct: true,
      },
    ],
    answers,
  });
}

await test("a question never answered is listed as not answered, at 0 points", () => {
  const result = present([
    {
      question_id: ids.choice,
      response_value: { selectedOptionIds: [ids.right] },
      is_correct: true,
      points_awarded: 1,
    },
    {
      question_id: ids.short,
      response_value: { selectedOptionIds: [], textResponse: "Too short." },
      is_correct: false,
      points_awarded: 0,
    },
  ]);
  assert.doesNotThrow(() => quizResultSchema.parse(result));
  assert.deepEqual(
    result.answers!.map((answer) => [
      answer.questionId,
      answer.pointsAwarded,
      answer.incompleteReason,
      answer.category,
    ]),
    [
      [ids.choice, 1, null, "core"],
      [ids.blank, 0, "not_answered", "important"],
      [ids.short, 0, "too_short", null],
    ],
  );
  const blank = result.answers!.find(
    (answer) => answer.questionId === ids.blank,
  )!;
  assert.equal(blank.isCorrect, false);
  assert.deepEqual(blank.selectedOptionTexts, []);
  assert.equal(blank.textResponse, null);
});

await test("a blank saved answer is not answered too", () => {
  const result = present([
    {
      question_id: ids.short,
      response_value: { selectedOptionIds: [], textResponse: "   " },
      is_correct: false,
      points_awarded: 0,
    },
  ]);
  assert.equal(
    result.answers!.find((answer) => answer.questionId === ids.short)!
      .incompleteReason,
    "not_answered",
  );
});

await test("the result carries the pass mark and no previous try by default", () => {
  const result = present([]);
  assert.equal(result.passPercentage, 70);
  assert.equal(result.previousAttempt, null);
  assert.doesNotThrow(() => quizResultSchema.parse(result));
});
