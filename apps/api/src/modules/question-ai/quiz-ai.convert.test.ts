import assert from "node:assert/strict";
import { test } from "node:test";
import { convertQuestion, convertQuiz } from "./quiz-ai.convert.ts";
import { QUIZ_AI_OUTPUT_SCHEMA, QUIZ_AI_SYSTEM } from "./quiz-ai.prompt.ts";

const rawQuestion = {
  type: "single_choice",
  prompt: "Which keyword declares a constant?",
  explanation: "const cannot be reassigned.",
  options: [
    { text: "const", correct: true },
    { text: "let", correct: false },
    { text: "var", correct: false },
  ],
};

function importanceOf(importance?: unknown) {
  const raw =
    importance === undefined ? rawQuestion : { ...rawQuestion, importance };
  const result = convertQuestion(raw, ["single_choice"], 0);
  assert.ok("question" in result, "the question converts");
  return result.question.importance;
}

function categoryOf(category?: unknown) {
  const raw =
    category === undefined ? rawQuestion : { ...rawQuestion, category };
  const result = convertQuestion(raw, ["single_choice"], 0);
  assert.ok("question" in result, "the question converts");
  return result.question.category;
}

await test("the AI's answer gives no importance, even when it sends one", () => {
  assert.equal(importanceOf(4), null);
  assert.equal(importanceOf(), null);
});

await test("the AI's suggested category is kept; anything else leaves the question without one", () => {
  for (const category of ["core", "important", "optional"])
    assert.equal(categoryOf(category), category);
  assert.equal(categoryOf("Must know"), null);
  assert.equal(categoryOf("interview"), null);
  assert.equal(categoryOf(4), null);
  assert.equal(categoryOf(), null);
});

await test("the AI is not asked for importance", () => {
  const required: readonly string[] =
    QUIZ_AI_OUTPUT_SCHEMA.properties.questions.items.required;
  assert.ok(!required.includes("importance"));
  assert.ok(QUIZ_AI_SYSTEM.startsWith("You write quiz questions"));
});

await test("the AI is asked for a category on every question", () => {
  const required: readonly string[] =
    QUIZ_AI_OUTPUT_SCHEMA.properties.questions.items.required;
  assert.ok(required.includes("category"));
});

await test("the right answers of a drafted quiz are not always first, and stay right", () => {
  const raw = (n: number, rights: number) => ({
    type: rights > 1 ? "multiple_choice" : "single_choice",
    prompt: `Question ${n}?`,
    options: ["r1", "r2", "w1", "w2"].map((name, at) => ({
      text: name,
      correct: at < rights,
    })),
  });
  const converted = convertQuiz(
    JSON.stringify({
      questions: Array.from({ length: 60 }, (_, n) => raw(n, (n % 2) + 1)),
    }),
    { allowed: ["single_choice", "multiple_choice"] },
  );
  assert.equal(converted.questions.length, 60);
  const singles: number[] = [];
  let rightsFirst = 0;
  for (const question of converted.questions) {
    const rights = question.options.filter((option) => option.isCorrect);
    if (question.questionType === "single_choice") {
      assert.deepEqual(
        rights.map((option) => option.text),
        ["r1"],
      );
      singles.push(question.options.indexOf(rights[0]!));
    } else {
      assert.deepEqual(rights.map((option) => option.text).sort(), [
        "r1",
        "r2",
      ]);
      if (question.options[0]!.isCorrect && question.options[1]!.isCorrect)
        rightsFirst += 1;
    }
    assert.deepEqual(
      question.options.map((option) => option.position),
      [0, 1, 2, 3],
    );
  }
  // 30 of 30 before; about 5 by chance.
  assert.ok(rightsFirst < 20, `${rightsFirst} of 30 have both rights first`);
  assert.ok(
    singles.every((place, at) => at === 0 || place !== singles[at - 1]),
    "never the same place twice in a row, so no pattern is left",
  );
});

await test("true/false keeps its order, and a rewritten question keeps the author's", () => {
  const trueFalse = {
    type: "true_false",
    prompt: "Node has one thread for your code.",
    options: [
      { text: "False", correct: false },
      { text: "True", correct: true },
    ],
  };
  const { questions } = convertQuiz(
    JSON.stringify({ questions: [trueFalse] }),
    {
      allowed: ["true_false"],
    },
  );
  assert.deepEqual(
    questions[0]!.options.map((option) => option.text),
    ["True", "False"],
  );
  const rewritten = convertQuestion(rawQuestion, ["single_choice"], 0);
  assert.ok("question" in rewritten);
  assert.deepEqual(
    rewritten.question.options.map((option) => option.text),
    ["const", "let", "var"],
  );
});

await test("options are plain text: code marks around words go, backticks that are code stay", () => {
  const optionOf = (text: string) => {
    const result = convertQuestion(
      {
        ...rawQuestion,
        options: [{ text, correct: true }, ...rawQuestion.options.slice(1)],
      },
      ["single_choice"],
      0,
    );
    assert.ok("question" in result);
    return result.question.options[0]!.text;
  };
  assert.equal(
    optionOf("Runs `fn` at once, then `next()`."),
    "Runs fn at once, then next().",
  );
  assert.equal(optionOf("`const`"), "const");
  assert.equal(optionOf("```js\nlet a = 1;\n```"), "let a = 1;");
  for (const code of ["`Hi ${name}`", "console.log(`a`)", "let s = `a`"])
    assert.equal(optionOf(code), code);
});
