import assert from "node:assert/strict";
import { test } from "node:test";
import {
  QUIZ_QUESTION_CATEGORY_LABELS,
  createQuizQuestionRequestSchema,
  createQuizRequestSchema,
  updateQuizQuestionRequestSchema,
  quizQuestionCategorySchema,
  quizWrittenGradeSchema,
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

await test("a quiz itself no longer takes importance stars", () => {
  for (const [name, schema, base] of [
    [
      "createQuizRequestSchema",
      createQuizRequestSchema,
      { title: "Quick check" },
    ],
    ["updateQuizRequestSchema", updateQuizRequestSchema, {}],
  ] as const) {
    assert.ok(schema.safeParse(base).success, `${name} takes no importance`);
    assert.equal(
      schema.safeParse({ ...base, importance: 3 }).success,
      false,
      `${name} refuses importance`,
    );
  }
});

await test("a question's category is one of the three steps, or null, on every question request", () => {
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
  ] as const;
  for (const { name, schema, base } of cases) {
    for (const category of ["core", "important", "optional", null])
      assert.ok(
        schema.safeParse({ ...base, category }).success,
        `${name} takes category ${String(category)}`,
      );
    assert.ok(schema.safeParse(base).success, `${name} takes no category`);
    for (const category of ["", "Must know", "interview", 3])
      assert.equal(
        schema.safeParse({ ...base, category }).success,
        false,
        `${name} refuses category ${JSON.stringify(category)}`,
      );
  }
});

await test("each category has the label learners and authors see", () => {
  assert.deepEqual(QUIZ_QUESTION_CATEGORY_LABELS, {
    core: "Must know",
    important: "Important",
    optional: "Extra practice",
  });
  assert.deepEqual(quizQuestionCategorySchema.options, [
    "core",
    "important",
    "optional",
  ]);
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

await test("a written answer's grade is a score from 0 to 100 with a label, a reason or none, and its source", () => {
  assert.equal(
    quizWrittenGradeSchema.safeParse({
      score: 50,
      label: "partly_correct",
      feedback: null,
      source: "ai",
    }).success,
    true,
  );
  assert.equal(
    quizWrittenGradeSchema.safeParse({
      score: 101,
      label: "correct",
      feedback: null,
      source: "ai",
    }).success,
    false,
  );
  assert.equal(
    quizWrittenGradeSchema.safeParse({
      score: 100,
      label: "correct",
      feedback: null,
      source: "teacher",
    }).success,
    false,
  );
});
