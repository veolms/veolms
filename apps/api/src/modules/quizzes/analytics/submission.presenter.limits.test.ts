import assert from "node:assert/strict";
import { test } from "node:test";
import { quizSubmissionSchema } from "@veolms/contracts";
import { presentQuizSubmission } from "./submission.presenter.ts";

const ids = {
  assignment: "00000000-0000-4000-8000-000000000101",
  student: "00000000-0000-4000-8000-000000000102",
  attempt: "00000000-0000-4000-8000-000000000103",
  written: "00000000-0000-4000-8000-000000000110",
  rated: "00000000-0000-4000-8000-000000000111",
  unrated: "00000000-0000-4000-8000-000000000112",
  right: "00000000-0000-4000-8000-000000000120",
  wrong: "00000000-0000-4000-8000-000000000121",
};

type Input = Parameters<typeof presentQuizSubmission>[0];

const attempt: Input["attempt"] = {
  id: ids.attempt,
  attempt_number: 1,
  status: "graded",
  started_at: new Date("2026-11-20T09:00:00.000Z"),
  submitted_at: new Date("2026-11-20T09:10:00.000Z"),
  score_obtained: 0,
  max_score: null,
  score_percentage: 0,
};

function present(
  questions: Input["questions"],
  answers: Input["answers"],
  options: Input["options"] = [],
) {
  return presentQuizSubmission({
    assignment: { id: ids.assignment, pass_percentage: 50 },
    quizTitle: "Limits",
    lessonTitle: "Writing answers",
    student: { id: ids.student, name: "Asha Rao" },
    attempts: [attempt],
    attempt,
    questions,
    options,
    answers,
  });
}

await test("a too-short answer shows as answered and incorrect", () => {
  const result = present(
    [
      {
        id: ids.written,
        question_type: "short_answer",
        points: 4,
        prompt: "Explain closures",
        explanation: null,
        answer_limits: { minLength: 60, maxLength: 1000 },
      },
    ],
    [
      {
        question_id: ids.written,
        response_value: { textResponse: "short" },
        is_correct: null,
        points_awarded: null,
      },
    ],
  );
  const [question] = result.attempt.questions;
  assert.equal(question!.answered, true);
  assert.equal(question!.isCorrect, false);
  assert.equal(question!.pointsAwarded, 0);
  assert.doesNotThrow(() => quizSubmissionSchema.parse(result));
});

await test("questions carry their importance, null when unrated", () => {
  const result = present(
    [
      {
        id: ids.rated,
        question_type: "single_choice",
        points: 1,
        prompt: "Rated",
        explanation: null,
        importance: 4,
      },
      {
        id: ids.unrated,
        question_type: "single_choice",
        points: 1,
        prompt: "Unrated",
        explanation: null,
      },
    ],
    [],
    [
      {
        id: ids.right,
        question_id: ids.rated,
        option_text: "Right",
        is_correct: true,
      },
      {
        id: ids.wrong,
        question_id: ids.unrated,
        option_text: "Wrong",
        is_correct: false,
      },
    ],
  );
  assert.deepEqual(
    result.attempt.questions.map((question) => question.importance),
    [4, null],
  );
});
