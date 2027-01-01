import assert from "node:assert/strict";
import { test } from "node:test";
import { quizResultSchema, quizSubmissionSchema } from "@veolms/contracts";
import { presentQuizSubmission } from "../analytics/submission.presenter.ts";
import { presentAttemptResult } from "./attempt.result.ts";

const ids = {
  attempt: "00000000-0000-4000-8000-000000000301",
  assignment: "00000000-0000-4000-8000-000000000302",
  student: "00000000-0000-4000-8000-000000000303",
  short: "00000000-0000-4000-8000-000000000312",
};
const longAnswer =
  "Dnuyreeg45ui and then some more letters so it passes the minimum length.";

const question = {
  id: ids.short,
  question_type: "short_answer" as const,
  points: 5,
  prompt: "How do you update a property of an existing object?",
  explanation: "Assign to it.",
  answer_limits: { minLength: 10, maxLength: 1000 },
};

function result(
  attempt: { status: "submitted" | "graded"; grading_next_at: Date | null },
  answer: Parameters<typeof presentAttemptResult>[0]["answers"][number],
  revealAnswers: boolean,
) {
  return presentAttemptResult({
    attempt: {
      id: ids.attempt,
      attempt_number: 1,
      score_obtained: attempt.status === "graded" ? 0 : null,
      max_score: attempt.status === "graded" ? 5 : null,
      score_percentage: attempt.status === "graded" ? 0 : null,
      is_passed: attempt.status === "graded" ? false : null,
      ...attempt,
    },
    assignment: {
      feedback_mode: "after_attempt",
      pass_percentage: 60,
      max_attempts: 3,
      available_until: null,
    },
    scope: { includeFeedback: true, revealAnswers },
    questions: [question],
    options: [],
    answers: [answer],
  });
}

void test("a written answer waiting for the AI scores nothing yet, not full points", () => {
  const waiting = result(
    { status: "submitted", grading_next_at: new Date() },
    {
      question_id: ids.short,
      response_value: { selectedOptionIds: [], textResponse: longAnswer },
      is_correct: null,
      points_awarded: null,
      grade_source: null,
    },
    false,
  );
  assert.doesNotThrow(() => quizResultSchema.parse(waiting));
  assert.equal(waiting.beingChecked, true);
  assert.equal(waiting.answers![0]!.pointsAwarded, 0);
  assert.equal(waiting.answers![0]!.isCorrect, false);
  assert.equal(waiting.answers![0]!.writtenGrade, null);
});

void test("the AI's score is shown; its reason only once answers are revealed", () => {
  const answer = {
    question_id: ids.short,
    response_value: { selectedOptionIds: [], textResponse: longAnswer },
    is_correct: false,
    points_awarded: 0,
    grade_source: "ai" as const,
    ai_score: 0,
    ai_feedback: "This does not answer the question.",
    ai_unsure: false,
  };
  const hidden = result(
    { status: "graded", grading_next_at: null },
    answer,
    false,
  );
  assert.doesNotThrow(() => quizResultSchema.parse(hidden));
  assert.equal(hidden.beingChecked, undefined);
  assert.deepEqual(hidden.answers![0]!.writtenGrade, {
    score: 0,
    label: "incorrect",
    feedback: null,
    source: "ai",
  });
  const shown = result(
    { status: "graded", grading_next_at: null },
    answer,
    true,
  );
  assert.equal(
    shown.answers![0]!.writtenGrade!.feedback,
    "This does not answer the question.",
  );
});

void test("an imported 'submitted' attempt is not taken for one being checked", () => {
  const imported = result(
    { status: "submitted", grading_next_at: null },
    {
      question_id: ids.short,
      response_value: { selectedOptionIds: [], textResponse: longAnswer },
      is_correct: true,
      points_awarded: 5,
    },
    false,
  );
  assert.equal(imported.beingChecked, undefined);
  assert.equal(imported.answers![0]!.pointsAwarded, 5);
});

void test("staff see the AI's reason and that it was unsure; no score while checking", () => {
  const present = (
    status: "submitted" | "graded",
    answer: Parameters<typeof presentQuizSubmission>[0]["answers"][number],
  ) => {
    const attempt = {
      id: ids.attempt,
      attempt_number: 1,
      status,
      started_at: new Date("2026-12-02T10:00:00Z"),
      submitted_at: new Date("2026-12-02T10:10:00Z"),
      score_obtained: status === "graded" ? 2.5 : null,
      max_score: status === "graded" ? 5 : null,
      score_percentage: status === "graded" ? 50 : null,
      grading_next_at: status === "submitted" ? new Date() : null,
    };
    return presentQuizSubmission({
      assignment: { id: ids.assignment, pass_percentage: 60 },
      quizTitle: "Objects",
      lessonTitle: null,
      student: { id: ids.student, name: "Learner" },
      attempts: [attempt],
      attempt,
      questions: [question],
      options: [],
      answers: [answer],
    });
  };
  const checking = present("submitted", {
    question_id: ids.short,
    response_value: { selectedOptionIds: [], textResponse: longAnswer },
    is_correct: null,
    points_awarded: null,
    grade_source: null,
  });
  assert.doesNotThrow(() => quizSubmissionSchema.parse(checking));
  assert.equal(checking.attempt.beingChecked, true);
  assert.equal(checking.attempt.score, null);
  assert.equal(checking.attempt.questions[0]!.pointsAwarded, null);

  const scored = present("graded", {
    question_id: ids.short,
    response_value: { selectedOptionIds: [], textResponse: longAnswer },
    is_correct: false,
    points_awarded: 2.5,
    grade_source: "ai",
    ai_score: 50,
    ai_feedback: "The right idea, but it misses how.",
    ai_unsure: true,
  });
  assert.doesNotThrow(() => quizSubmissionSchema.parse(scored));
  assert.deepEqual(scored.attempt.questions[0]!.writtenGrade, {
    score: 50,
    label: "partly_correct",
    feedback: "The right idea, but it misses how.",
    source: "ai",
    unsure: true,
  });
  assert.equal(scored.attempt.questions[0]!.pointsAwarded, 2.5);
});
