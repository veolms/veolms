import assert from "node:assert/strict";
import { test } from "node:test";
import { noteQuestionVerdict } from "./note-quiz.verdict.ts";

const options = [
  { id: "A", isCorrect: false, feedback: "A is the browser.", position: 0 },
  { id: "B", isCorrect: true, feedback: null, position: 1 },
  { id: "C", isCorrect: false, feedback: null, position: 2 },
  { id: "D", isCorrect: false, feedback: "D is the disk.", position: 3 },
];

function v(questionType: string, pickedIds: string[], opts = options) {
  return noteQuestionVerdict({
    questionType,
    explanation: "Because B.",
    options: opts,
    pickedIds,
  });
}

await test("a right single choice gives the explanation", () =>
  assert.deepEqual(v("single_choice", ["B"]), {
    correct: true,
    reason: "Because B.",
    missedRight: false,
  }));

await test("a wrong pick gives that option's feedback", () =>
  assert.deepEqual(v("single_choice", ["A"]), {
    correct: false,
    reason: "A is the browser.",
    missedRight: false,
  }));

await test("a wrong pick without feedback gives a null reason", () =>
  assert.deepEqual(v("single_choice", ["C"]), {
    correct: false,
    reason: null,
    missedRight: false,
  }));

await test("multiple choice: two wrong picks give the first wrong pick's feedback by option position", () =>
  assert.deepEqual(v("multiple_choice", ["D", "A"]), {
    correct: false,
    reason: "A is the browser.",
    missedRight: false,
  }));

await test("multiple choice: a wrong pick plus a missed right gives the wrong pick's feedback, missedRight false", () => {
  const two = options.map((o) =>
    o.id === "C" ? { ...o, isCorrect: true } : o,
  );
  assert.deepEqual(v("multiple_choice", ["A"], two), {
    correct: false,
    reason: "A is the browser.",
    missedRight: false,
  });
});

await test("multiple choice: only right picks, one missing, gives missedRight true and a null reason", () => {
  const two = options.map((o) =>
    o.id === "C" ? { ...o, isCorrect: true } : o,
  );
  assert.deepEqual(v("multiple_choice", ["B"], two), {
    correct: false,
    reason: null,
    missedRight: true,
  });
});

await test("true/false right and wrong", () => {
  const tf = [
    { id: "T", isCorrect: true, feedback: null, position: 0 },
    { id: "F", isCorrect: false, feedback: "It is true.", position: 1 },
  ];
  assert.deepEqual(v("true_false", ["T"], tf), {
    correct: true,
    reason: "Because B.",
    missedRight: false,
  });
  assert.deepEqual(v("true_false", ["F"], tf), {
    correct: false,
    reason: "It is true.",
    missedRight: false,
  });
});
