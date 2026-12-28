import assert from "node:assert/strict";
import { test } from "node:test";

import type { LearnerQuizAttempt, QuizResult } from "@veolms/contracts";

import {
  move,
  pick,
  questionDoc,
  questionFile,
  resultLines,
  saveBody,
  splitPrompt,
  typeAnswer,
  unanswered,
  type QuizSession,
} from "../quiz-model.ts";

type Question = LearnerQuizAttempt["questions"][number];
const uid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const question = (
  n: number,
  questionType: Question["questionType"],
): Question => ({
  id: uid(n),
  questionType,
  prompt: `Q${n}\nmore`,
  points: 1,
  importance: 1,
  options: [1, 2, 3, 4].map((o) => ({ id: uid(n * 10 + o), text: `opt${o}` })),
});
const session = (types: Question["questionType"][]): QuizSession => ({
  attemptId: uid(999),
  questions: types.map((t, i) => question(i + 1, t)),
  index: 0,
  answers: {},
});

test("splitPrompt takes the first js block and keeps surrounding text", () => {
  const r = splitPrompt(
    "Before\n```js\nconsole.log(1)\n```\nAfter\n```ts\nlet a\n```",
  );
  assert.deepEqual(r.code, {
    language: "js",
    code: "console.log(1)",
    runnable: true,
    ext: ".js",
  });
  assert.ok(r.text.includes("Before") && r.text.includes("After"));
  assert.ok(r.text.includes("```ts"));
  assert.ok(!r.text.includes("console.log"));
});

test("splitPrompt: ts and bash are shown but not runnable", () => {
  assert.equal(splitPrompt("```ts\nlet a\n```").code?.runnable, false);
  assert.equal(splitPrompt("```bash\nls\n```").code?.runnable, false);
  assert.equal(splitPrompt("```javascript\n1\n```").code?.runnable, true);
  assert.equal(splitPrompt("no code").code, null);
});

test("pick: single replaces, multiple toggles, bad index changes nothing", () => {
  let s = session(["single_choice", "multiple_choice", "short_answer"]);
  s = pick(s, 0);
  s = pick(s, 2);
  assert.deepEqual(s.answers[uid(1)]?.selectedOptionIds, [uid(13)]);
  s = move(s, 1);
  s = pick(s, 0);
  s = pick(s, 1);
  s = pick(s, 0);
  assert.deepEqual(s.answers[uid(2)]?.selectedOptionIds, [uid(22)]);
  assert.equal(pick(s, 7), s);
  s = move(s, 1);
  assert.equal(pick(s, 0), s);
});

test("typeAnswer, move clamp, unanswered, saveBody", () => {
  let s = session(["short_answer", "true_false"]);
  assert.equal(unanswered(s), 2);
  s = typeAnswer(s, "hi");
  assert.equal(unanswered(s), 1);
  assert.equal(move(s, -1).index, 0);
  assert.equal(move(move(s, 1), 1).index, 1);
  assert.deepEqual(saveBody(s, uid(1)), {
    answers: [
      {
        questionId: uid(1),
        responseValue: { selectedOptionIds: [], textResponse: "hi" },
      },
    ],
  });
  assert.deepEqual(
    saveBody(s, uid(2)).answers[0]?.responseValue.selectedOptionIds,
    [],
  );
});

const result = (over: Partial<QuizResult>): QuizResult => ({
  attemptId: uid(999),
  attemptNumber: 1,
  score: 1,
  maxScore: 2,
  percentage: 50,
  passPercentage: 50,
  previousAttempt: null,
  passed: false,
  status: "submitted",
  feedbackMode: "after_submit",
  ...over,
});

test("resultLines shows marks when revealed, nothing when hidden", () => {
  const shown = resultLines(
    result({
      answers: [
        {
          questionId: uid(1),
          prompt: "Q1\nmore",
          selectedOptionTexts: ["a"],
          correctOptionTexts: ["b"],
          isCorrect: false,
          pointsAwarded: 0,
          explanation: null,
          pickedOptionFeedback: [],
          importance: 1,
        },
      ],
    }),
  );
  assert.ok(shown[0]?.includes("1") && shown[0]?.includes("2"));
  assert.ok(
    shown[1]?.startsWith("✗") &&
      shown[1]?.includes("Q1") &&
      shown[1]?.includes("b"),
  );
  const hidden = resultLines(result({ feedbackMode: "after_attempt" }));
  assert.equal(hidden.length, 2);
  assert.equal(hidden[1], "Answers are shown after your last attempt.");
  assert.equal(resultLines(result({ feedbackMode: "never" })).length, 1);
});

test("questionDoc names the file Question N, in a folder of its own quiz", () => {
  const FENCE = "```";
  const withCode = (language: string) => ({
    ...question(1, "single_choice"),
    prompt: `What prints?\n${FENCE}${language}\nconsole.log(1)\n${FENCE}`,
  });
  assert.deepEqual(questionDoc("A", withCode("js"), 0), {
    path: "/A/Question 1.js",
    text: "console.log(1)",
  });
  assert.equal(questionDoc("A", withCode("ts"), 2).path, "/A/Question 3.ts");
  assert.equal(questionDoc("A", withCode(""), 0).path, "/A/Question 1.txt");
  const plain = {
    ...question(2, "true_false"),
    prompt: "Is 1 odd?\nYes or no.",
  };
  // Without code there is nothing to open: the panel shows the question.
  assert.equal(questionDoc("A", plain, 1).text, undefined);
  // Two quizzes never share a name; one quiz's questions never do either.
  assert.notEqual(
    questionDoc("A", plain, 0).path,
    questionDoc("B", plain, 0).path,
  );
});

test("questionFile is the name a learner sees for a question's code", () => {
  assert.equal(questionFile(0, ".js"), "Question 1.js");
  assert.equal(questionFile(11, ".md"), "Question 12.md");
});
