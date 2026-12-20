import assert from "node:assert/strict";
import { test } from "node:test";
import {
  carryAnswer,
  keptWrittenGrade,
  matchAcrossVersions,
  normaliseOptionText,
  questionTextUnchanged,
  questionTypeChanged,
  wrongLastTime,
} from "./attempt.try-again.ts";

const opts = (...texts: string[]) =>
  texts.map((t, i) => ({ id: `o${i}`, text: t }));
const withIds = (pairs: [string, string][]) =>
  pairs.map(([id, text]) => ({ id, text }));

await test("normaliseOptionText trims and collapses whitespace", () => {
  assert.equal(normaliseOptionText("  a   b\n c "), "a b c");
});

await test("an option carries over by its text, case kept", () => {
  const oldOptions = withIds([["old1", "Promise"]]);
  const base = {
    questionType: "single_choice",
    sameVersion: false,
    old: { selectedOptionIds: ["old1"] },
    oldOptions,
  };
  assert.deepEqual(
    carryAnswer({ ...base, newOptions: withIds([["new1", " Promise "]]) }),
    { selectedOptionIds: ["new1"] },
  );
  assert.equal(
    carryAnswer({ ...base, newOptions: withIds([["new1", "promise"]]) }),
    null,
  );
});

await test("duplicate texts among the new options leave the question blank", () => {
  assert.equal(
    carryAnswer({
      questionType: "single_choice",
      sameVersion: false,
      old: { selectedOptionIds: ["old1"] },
      oldOptions: withIds([["old1", "Yes"]]),
      newOptions: withIds([
        ["n1", "Yes"],
        ["n2", "Yes "],
      ]),
    }),
    null,
  );
});

await test("a partly matched multiple choice is left blank", () => {
  assert.equal(
    carryAnswer({
      questionType: "multiple_choice",
      sameVersion: false,
      old: { selectedOptionIds: ["old1", "old2"] },
      oldOptions: withIds([
        ["old1", "A"],
        ["old2", "B"],
      ]),
      newOptions: withIds([["n1", "A"]]),
    }),
    null,
  );
});

await test("the same version copies ids as they are, even with duplicate texts", () => {
  const options = withIds([
    ["o1", "Yes"],
    ["o2", "Yes"],
  ]);
  assert.deepEqual(
    carryAnswer({
      questionType: "single_choice",
      sameVersion: true,
      old: { selectedOptionIds: ["o2"] },
      oldOptions: options,
      newOptions: options,
    }),
    { selectedOptionIds: ["o2"] },
  );
});

await test("a written answer is copied unchanged, even over the new limit", () => {
  const old = { selectedOptionIds: [], textResponse: "x".repeat(5000) };
  assert.deepEqual(
    carryAnswer({
      questionType: "short_answer",
      sameVersion: false,
      old,
      oldOptions: [],
      newOptions: [],
    }),
    old,
  );
});

await test("a blank old answer copies nothing", () => {
  assert.equal(
    carryAnswer({
      questionType: "short_answer",
      sameVersion: true,
      old: { selectedOptionIds: [], textResponse: "  " },
      oldOptions: opts(),
      newOptions: opts(),
    }),
    null,
  );
});

await test("a question is followed back through its lineage", () => {
  const lineage = [
    { question_id: "q3", ancestor_id: "q3" },
    { question_id: "q3", ancestor_id: "q2" },
    { question_id: "q3", ancestor_id: "q1" },
    { question_id: "q9", ancestor_id: "q9" },
  ];
  assert.deepEqual(
    [...matchAcrossVersions(["q3", "q9"], lineage, new Set(["q1"]))],
    [["q3", "q1"]],
  );
});

await test("wrongLastTime lists partly right, wrong and missing rows", () => {
  const matched = new Map([
    ["newA", "a"],
    ["newB", "b"],
    ["newC", "c"],
    ["newD", "d"],
    ["newE", "e"],
  ]);
  const oldPoints = new Map([
    ["a", 5],
    ["b", 5],
    ["c", 0],
    ["d", 5],
    ["e", 5],
  ]);
  assert.deepEqual(
    wrongLastTime({
      matched,
      oldPoints,
      oldAnswers: [
        { question_id: "a", points_awarded: 2.5 },
        { question_id: "b", points_awarded: 5 },
        { question_id: "c", points_awarded: 0 },
        { question_id: "d", points_awarded: null },
      ],
    }),
    ["newA", "newE"],
  );
  assert.deepEqual(wrongLastTime({ matched, oldPoints, oldAnswers: [] }), []);
});

const earlier = (over: Record<string, unknown> = {}) => ({
  response_value: { selectedOptionIds: [], textResponse: "a" },
  points_awarded: 2.5 as number | null,
  is_correct: false as boolean | null,
  grade_source: "ai" as "ai" | "rule" | "key" | null,
  ai_score: 50 as number | null,
  ai_confidence: 0.9 as number | null,
  ai_feedback: "ok" as string | null,
  ai_unsure: false,
  ...over,
});

await test("an unchanged AI grade is kept", () => {
  const kept = keptWrittenGrade({
    currentText: "a",
    earlier: earlier(),
    points: 5,
  });
  assert.equal(kept?.pointsAwarded, 2.5);
  assert.equal(kept?.gradeSource, "ai");
  assert.deepEqual(kept?.ai, {
    ai_score: 50,
    ai_confidence: 0.9,
    ai_feedback: "ok",
    ai_unsure: false,
  });
});

await test("a kept grade scales to the question's new points", () => {
  const kept = keptWrittenGrade({
    currentText: "a",
    earlier: earlier({ points_awarded: 2 }),
    points: 5,
  });
  assert.equal(kept?.pointsAwarded, 2.5);
});

await test("a kept grade keeps the earlier right-or-wrong verdict", () => {
  const input = { currentText: "a", points: 5 };
  // Mostly right: correct without full marks.
  assert.equal(
    keptWrittenGrade({
      ...input,
      earlier: earlier({ points_awarded: 3.75, is_correct: true }),
    })?.isCorrect,
    true,
  );
  // A 0-point question that was wrong stays wrong, not "full marks of 0".
  assert.equal(
    keptWrittenGrade({
      ...input,
      points: 0,
      earlier: earlier({ points_awarded: 0, is_correct: false }),
    })?.isCorrect,
    false,
  );
});

await test("an edited answer, no earlier score or a rule grade is not kept", () => {
  const base = { currentText: "a", points: 5 };
  assert.equal(
    keptWrittenGrade({ ...base, currentText: "b", earlier: earlier() }),
    null,
  );
  assert.equal(
    keptWrittenGrade({ ...base, earlier: earlier({ points_awarded: null }) }),
    null,
  );
  assert.equal(
    keptWrittenGrade({ ...base, earlier: earlier({ grade_source: "rule" }) }),
    null,
  );
});

await test("the text is cleaned before it is compared", () => {
  assert.notEqual(
    keptWrittenGrade({
      currentText: "a  \r\n",
      earlier: earlier(),
      points: 5,
    }),
    null,
  );
});

await test("a choice answer is not copied into a written question", () => {
  const options = withIds([["o1", "A"]]);
  assert.equal(
    carryAnswer({
      questionType: "short_answer",
      sameVersion: true,
      old: { selectedOptionIds: ["o1"] },
      oldOptions: options,
      newOptions: [],
    }),
    null,
  );
});

await test("two picks are not copied into a one-answer question", () => {
  const oldOptions = withIds([
    ["old1", "A"],
    ["old2", "B"],
  ]);
  const newOptions = withIds([
    ["n1", "A"],
    ["n2", "B"],
  ]);
  for (const questionType of ["single_choice", "true_false"]) {
    for (const sameVersion of [true, false]) {
      assert.equal(
        carryAnswer({
          questionType,
          sameVersion,
          old: { selectedOptionIds: ["old1", "old2"] },
          oldOptions,
          newOptions: sameVersion ? oldOptions : newOptions,
        }),
        null,
      );
    }
  }
});

await test("a written-only answer leaves a choice question blank", () => {
  const options = withIds([["o1", "A"]]);
  for (const sameVersion of [true, false]) {
    assert.equal(
      carryAnswer({
        questionType: "single_choice",
        sameVersion,
        old: { selectedOptionIds: [], textResponse: "my words" },
        oldOptions: [],
        newOptions: options,
      }),
      null,
    );
  }
});

await test("two old picks that land on one new option leave the question blank", () => {
  assert.equal(
    carryAnswer({
      questionType: "multiple_choice",
      sameVersion: false,
      old: { selectedOptionIds: ["old1", "old2"] },
      oldOptions: withIds([
        ["old1", "Yes"],
        ["old2", "Yes "],
      ]),
      newOptions: withIds([["n1", "Yes"]]),
    }),
    null,
  );
});

await test("a score is kept across versions only when the question text is unchanged", () => {
  const input = {
    currentText: "a",
    earlier: earlier(),
    points: 5,
  };
  assert.notEqual(
    keptWrittenGrade({ ...input, questionUnchanged: true }),
    null,
  );
  assert.equal(keptWrittenGrade({ ...input, questionUnchanged: false }), null);
  // The same version never passes the flag: its question cannot have changed.
  assert.notEqual(keptWrittenGrade(input), null);
});

await test("questionTextUnchanged compares prompt and explanation, whitespace and null aside", () => {
  const q = { prompt: "How do you wait?", explanation: null };
  const same = { sameVersion: false, old: q };
  assert.equal(
    questionTextUnchanged({
      ...same,
      current: { prompt: " How do you wait? ", explanation: "" },
    }),
    true,
  );
  assert.equal(
    questionTextUnchanged({
      ...same,
      current: { prompt: "How do you wait for it?", explanation: null },
    }),
    false,
  );
  assert.equal(
    questionTextUnchanged({
      ...same,
      current: { prompt: "How do you wait?", explanation: "Use await." },
    }),
    false,
  );
  assert.equal(
    questionTextUnchanged({
      sameVersion: true,
      old: q,
      current: { prompt: "Something else", explanation: "x" },
    }),
    true,
  );
});

await test("a kept grade is the earlier AI level on the question's points now", () => {
  // 0.02 of 0.03 was a 50% verdict on a tiny question; now it is worth 100.
  const kept = keptWrittenGrade({
    currentText: "a",
    earlier: earlier({ points_awarded: 0.02, ai_score: 50 }),
    points: 100,
  });
  assert.equal(kept?.pointsAwarded, 50);
  // A question moved from 4 to 100 points scores as a fresh grade would.
  for (const level of [0, 25, 50, 75, 100]) {
    assert.equal(
      keptWrittenGrade({
        currentText: "a",
        earlier: earlier({ points_awarded: level / 25, ai_score: level }),
        points: 100,
      })?.pointsAwarded,
      level,
    );
  }
});

await test("a kept grade needs a real AI level, or the AI grades it fresh", () => {
  const input = { currentText: "a", points: 5 };
  for (const ai_score of [null, 60, -25, 125, Number.NaN])
    assert.equal(
      keptWrittenGrade({ ...input, earlier: earlier({ ai_score }) }),
      null,
    );
});

await test("an answer is not carried into a question of another type", () => {
  const options = withIds([["o1", "A"]]);
  const input = {
    old: { selectedOptionIds: ["o1"] },
    oldOptions: options,
    newOptions: options,
  };
  assert.deepEqual(
    carryAnswer({
      ...input,
      questionType: "multiple_choice",
      sameVersion: false,
      oldQuestionType: "multiple_choice",
    }),
    { selectedOptionIds: ["o1"] },
  );
  assert.equal(
    carryAnswer({
      ...input,
      questionType: "multiple_choice",
      sameVersion: false,
      oldQuestionType: "single_choice",
    }),
    null,
  );
  assert.equal(
    questionTypeChanged({
      sameVersion: false,
      oldQuestionType: "single_choice",
      questionType: "multiple_choice",
    }),
    true,
  );
  assert.equal(
    questionTypeChanged({
      sameVersion: true,
      oldQuestionType: "single_choice",
      questionType: "multiple_choice",
    }),
    false,
  );
});

await test("questionTextUnchanged keeps inner spaces but ignores outer ones and line endings", () => {
  const same = (a: string, b: string) =>
    questionTextUnchanged({
      sameVersion: false,
      old: { prompt: a, explanation: null },
      current: { prompt: b, explanation: "" },
    });
  assert.equal(
    same('What is the length of "a  b"?', 'What is the length of "a b"?'),
    false,
  );
  assert.equal(same("  What is it?\r\nSay.  ", "What is it?\nSay."), true);
});
