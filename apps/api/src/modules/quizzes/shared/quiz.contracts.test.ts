import assert from "node:assert/strict";
import { test } from "node:test";
import {
  QUIZ_QUESTION_CATEGORY_LABELS,
  createQuizQuestionRequestSchema,
  createQuizRequestSchema,
  updateQuizQuestionRequestSchema,
  quizQuestionCategorySchema,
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

await test("a question's category is one of the four kinds, or null, on every question request", () => {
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
    for (const category of [
      "core",
      "interview",
      "real_world",
      "optional",
      null,
    ])
      assert.ok(
        schema.safeParse({ ...base, category }).success,
        `${name} takes category ${String(category)}`,
      );
    assert.ok(schema.safeParse(base).success, `${name} takes no category`);
    for (const category of ["", "Must know", "important", 3])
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
    interview: "Interview",
    real_world: "Real world",
    optional: "Extra practice",
  });
  assert.deepEqual(quizQuestionCategorySchema.options, [
    "core",
    "interview",
    "real_world",
    "optional",
  ]);
});

await test("importance stars are gone from every quiz request", () => {
  for (const [name, schema, base] of [
    [
      "createQuizQuestionRequestSchema",
      createQuizQuestionRequestSchema,
      singleChoice,
    ],
    ["updateQuizQuestionRequestSchema", updateQuizQuestionRequestSchema, {}],
    [
      "createQuizRequestSchema",
      createQuizRequestSchema,
      { title: "Quick check" },
    ],
    ["updateQuizRequestSchema", updateQuizRequestSchema, {}],
  ] as const)
    assert.equal(
      schema.safeParse({ ...base, importance: 3 }).success,
      false,
      `${name} refuses importance`,
    );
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
