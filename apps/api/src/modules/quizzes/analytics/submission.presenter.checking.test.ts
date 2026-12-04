import assert from "node:assert/strict";
import { test } from "node:test";
import { quizSubmissionSchema } from "@veolms/contracts";
import { presentQuizSubmission } from "./submission.presenter.ts";

/** An attempt whose written answer still waits for the AI, in the staff list. */
const ids = {
  assignment: "00000000-0000-4000-8000-000000000001",
  student: "00000000-0000-4000-8000-000000000002",
  graded: "00000000-0000-4000-8000-000000000003",
  checking: "00000000-0000-4000-8000-000000000004",
  written: "00000000-0000-4000-8000-000000000012",
};

type Attempt = Parameters<typeof presentQuizSubmission>[0]["attempt"];

const graded: Attempt = {
  id: ids.graded,
  attempt_number: 1,
  status: "graded",
  started_at: new Date("2026-12-01T07:50:00.000Z"),
  submitted_at: new Date("2026-12-01T08:03:50.000Z"),
  score_obtained: 4,
  max_score: 5,
  score_percentage: 80,
  grading_next_at: null,
};
const checking: Attempt = {
  id: ids.checking,
  attempt_number: 2,
  status: "submitted",
  started_at: new Date("2026-12-04T07:50:00.000Z"),
  submitted_at: new Date("2026-12-04T08:03:50.000Z"),
  score_obtained: null,
  max_score: null,
  score_percentage: null,
  grading_next_at: new Date("2026-12-04T08:04:50.000Z"),
};

function present(shown: Attempt) {
  return presentQuizSubmission({
    assignment: { id: ids.assignment, pass_percentage: 60 },
    quizTitle: "Objects",
    lessonTitle: null,
    student: { id: ids.student, name: "Learner" },
    attempts: [checking, graded],
    attempt: shown,
    questions: [
      {
        id: ids.written,
        question_type: "short_answer",
        points: 5,
        prompt: "Explain",
        explanation: null,
      },
    ],
    options: [],
    answers: [],
  });
}

void test("in the staff list, an attempt still being checked by AI has no score, percentage or result yet, not 0 and failed", () => {
  // Opened on the graded attempt: the other one is only listed.
  const submission = present(graded);
  assert.doesNotThrow(() => quizSubmissionSchema.parse(submission));
  const listed = submission.attempts.find((item) => item.id === ids.checking)!;
  assert.equal(listed.score, null);
  assert.equal(listed.percentage, null);
  assert.equal(listed.passed, null);

  const done = submission.attempts.find((item) => item.id === ids.graded)!;
  assert.equal(done.score, 4);
  assert.equal(done.percentage, 80);
  assert.equal(done.passed, true);
});

void test("the list and the opened attempt agree while it is being checked", () => {
  const submission = present(checking);
  const listed = submission.attempts.find((item) => item.id === ids.checking)!;
  assert.equal(submission.attempt.score, null);
  assert.equal(listed.score, submission.attempt.score);
  assert.equal(listed.passed, submission.attempt.passed);
});
