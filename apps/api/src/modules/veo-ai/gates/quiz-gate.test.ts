import assert from "node:assert/strict";
import { test } from "node:test";
import { checkQuizDraft, samePrompt } from "./quiz-gate.ts";

function question(
  prompt: string,
  over: { options?: string[]; rightAt?: number; type?: string } = {},
) {
  const texts = over.options ?? ["one", "two", "six"];
  const rightAt = over.rightAt ?? 1;
  return {
    questionType: over.type ?? "single_choice",
    prompt,
    options: texts.map((text, index) => ({
      text,
      isCorrect: index === rightAt,
    })),
  };
}

await test("samePrompt ignores case, backticks, quotes, spacing and end punctuation", () => {
  assert.equal(samePrompt("  What is  `x`?  ", "what is x"), true);
  assert.equal(samePrompt('What does "map" do?', "What does map do."), true);
  assert.equal(samePrompt("What does map do?", "What does filter do?"), false);
});

await test("samePrompt keeps operators: code questions that differ stay different", () => {
  assert.equal(samePrompt("What is 2 + 2?", "What is 2 - 2?"), false);
  assert.equal(samePrompt("Is a == b?", "Is a === b?"), false);
  assert.equal(samePrompt("What is i++?", "What is i--?"), false);
});

await test("a repeat of a live question is an error", () => {
  const result = checkQuizDraft([question("What does `setTimeout` do?")], {
    livePrompts: ["what does setTimeout do"],
  });
  assert.equal(result.ok, false);
  assert.deepEqual(result.errors, [
    {
      index: 0,
      message: "Question 1 repeats a question this lecture already has.",
    },
  ]);
});

await test("right answer always first: one warning for the draft", () => {
  const five = Array.from({ length: 5 }, (_, n) =>
    question(`Q${n}`, { rightAt: 0 }),
  );
  assert.deepEqual(checkQuizDraft(five, { livePrompts: [] }).warnings, [
    {
      index: null,
      message:
        "The right answer is option A in 5 of 5 single-choice questions.",
    },
  ]);
});

await test("the same place in 3 of 5 is not yet a pattern; 4 of 5 is", () => {
  const draft = (same: number) =>
    Array.from({ length: 5 }, (_, n) =>
      question(`Q${n}`, { rightAt: n < same ? 2 : n % 2 }),
    );
  assert.deepEqual(checkQuizDraft(draft(3), { livePrompts: [] }).warnings, []);
  assert.deepEqual(checkQuizDraft(draft(4), { livePrompts: [] }).warnings, [
    {
      index: null,
      message:
        "The right answer is option C in 4 of 5 single-choice questions.",
    },
  ]);
});

await test("a normal press writes three: all three in one place warn, two do not", () => {
  const draft = (rightAt: number[]) =>
    checkQuizDraft(
      rightAt.map((at, n) => question(`Q${n}`, { rightAt: at })),
      { livePrompts: [] },
    ).warnings.map((issue) => issue.message);
  assert.deepEqual(draft([0, 0, 0]), [
    "The right answer is option A in 3 of 3 single-choice questions.",
  ]);
  assert.deepEqual(draft([0, 0, 1]), []);
  assert.deepEqual(draft([0, 0]), []);
});

const ORDER_CODE =
  "```js\nPromise.resolve().then(() => console.log('a'));\nprocess.nextTick(() => console.log('b'));\n```";

await test("code whose print order may differ between require and import files gets a warning", () => {
  const warnings = (prompt: string) => {
    // Never refused: inside a timer both kinds of file print the same.
    const gate = checkQuizDraft([question(prompt)], { livePrompts: [] });
    assert.equal(gate.ok, true);
    return gate.warnings;
  };
  assert.match(
    warnings(`What does this code print?\n\n${ORDER_CODE}`)[0]!.message,
    /^Question 1: .*CommonJS.*ES module/,
  );
  for (const named of [
    `In a CommonJS file, what does this print?\n\n${ORDER_CODE}`,
    `In an ES module, what does this print?\n\n${ORDER_CODE}`,
    `What does \`app.mjs\` print?\n\n${ORDER_CODE}`,
    ORDER_CODE.replace("js\n", "js\nconst fs = require('fs');\n"),
    ORDER_CODE.replace("js\n", "js\nimport fs from 'fs';\n"),
  ])
    assert.deepEqual(warnings(named), [], named);
  // Only one of the two queues: the same in both kinds of file.
  assert.deepEqual(warnings("```js\nprocess.nextTick(() => {});\n```"), []);
  assert.deepEqual(
    warnings("Which queue is emptied first, nextTick or promises?"),
    [],
  );
});

await test("true/false and multiple-choice questions are not counted for the place", () => {
  const mixed = [
    ...Array.from({ length: 2 }, (_, n) => question(`Q${n}`, { rightAt: 0 })),
    ...Array.from({ length: 4 }, (_, n) =>
      question(`T${n}`, {
        type: "true_false",
        options: ["True", "False"],
        rightAt: 0,
      }),
    ),
  ];
  assert.deepEqual(checkQuizDraft(mixed, { livePrompts: [] }).warnings, []);
});

await test("a much longer right option warns", () => {
  const long = question("Q", {
    options: [
      "no",
      "no",
      "It runs after the current call stack is empty and the timer has passed",
    ],
    rightAt: 2,
  });
  assert.deepEqual(checkQuizDraft([long], { livePrompts: [] }).warnings, [
    {
      index: 0,
      message: "Question 1: the right option is much longer than the others.",
    },
  ]);
});

await test("a clean draft passes with nothing to say", () => {
  const mixed = [0, 1, 2, 1].map((at, n) => question(`Q${n}`, { rightAt: at }));
  assert.deepEqual(checkQuizDraft(mixed, { livePrompts: [] }), {
    ok: true,
    errors: [],
    warnings: [],
  });
});

await test("the same question twice in one draft is an error", () => {
  const { errors } = checkQuizDraft(
    [question("What is a timer?"), question("What is a `timer`")],
    { livePrompts: [] },
  );
  assert.deepEqual(
    errors.map((error) => error.index),
    [1],
  );
});

await test("a block of code is compared as written", () => {
  const prints = (code: string) =>
    `What does it print?\n\`\`\`js\n${code}\n\`\`\``;
  const number = prints("console.log(1 + 2)");
  assert.equal(samePrompt(number, prints('console.log("1" + 2)')), false);
  assert.equal(samePrompt(number, `${number} `), true);
});
