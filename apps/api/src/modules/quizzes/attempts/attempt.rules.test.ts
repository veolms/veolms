import assert from "node:assert/strict";
import { test } from "node:test";
import type { AnswerLimitStatus } from "@veolms/contracts";
import {
  answerIssues,
  blankAnswersToRecord,
  classifyGradedItems,
  incompleteReason,
} from "./attempt.rules.ts";

const item = (
  questionId: string,
  answered: boolean,
  limitStatus: AnswerLimitStatus | null = null,
) => ({ questionId, answered, limitStatus });

await test("blank answers are reported before short ones", () =>
  assert.deepEqual(
    classifyGradedItems([item("a", false), item("b", true, "too_short")], true),
    { kind: "refuse", code: "ALL_QUESTIONS_REQUIRED", questionIds: ["a"] },
  ));

await test("an answer over the maximum is reported before short ones", () =>
  assert.deepEqual(
    classifyGradedItems(
      [item("a", true, "too_short"), item("b", true, "too_long")],
      true,
    ),
    { kind: "refuse", code: "ANSWER_TOO_LONG", questionIds: ["b"] },
  ));

await test("only too-short answers: ANSWER_TOO_SHORT lists them in question order", () =>
  assert.deepEqual(
    classifyGradedItems(
      [
        item("a", true, "too_short"),
        item("b", true),
        item("c", true, "too_short"),
      ],
      true,
    ),
    { kind: "refuse", code: "ANSWER_TOO_SHORT", questionIds: ["a", "c"] },
  ));

await test("time ran out: a too-short answer still counts as answered, so the attempt is graded", () =>
  assert.deepEqual(
    classifyGradedItems(
      [item("a", true, "too_short"), item("b", false)],
      false,
    ),
    { kind: "grade" },
  ));

await test("time ran out with nothing answered: expired", () =>
  assert.deepEqual(classifyGradedItems([item("a", false)], false), {
    kind: "expire",
  }));

await test("issues name each question by its path", () =>
  assert.deepEqual(answerIssues(["a", "b"], "Too short"), [
    { path: "/questions/a", message: "Too short" },
    { path: "/questions/b", message: "Too short" },
  ]));

await test("submit anyway: blank and too-short answers pass the gate and are graded", () =>
  assert.deepEqual(
    classifyGradedItems(
      [item("a", false), item("b", true, "too_short"), item("c", true)],
      true,
      { allowIncomplete: true },
    ),
    { kind: "grade" },
  ));

await test("submit anyway with nothing answered is still graded, not expired", () =>
  assert.deepEqual(
    classifyGradedItems([item("a", false), item("b", false)], true, {
      allowIncomplete: true,
    }),
    { kind: "grade" },
  ));

await test("submit anyway still refuses an answer over its maximum", () =>
  assert.deepEqual(
    classifyGradedItems([item("a", false), item("b", true, "too_long")], true, {
      allowIncomplete: true,
    }),
    { kind: "refuse", code: "ANSWER_TOO_LONG", questionIds: ["b"] },
  ));

await test("without submit anyway the two refusals are unchanged", () => {
  for (const options of [undefined, { allowIncomplete: false }]) {
    assert.deepEqual(
      classifyGradedItems(
        [item("a", false), item("b", true, "too_short")],
        true,
        options,
      ),
      { kind: "refuse", code: "ALL_QUESTIONS_REQUIRED", questionIds: ["a"] },
    );
    assert.deepEqual(
      classifyGradedItems([item("b", true, "too_short")], true, options),
      { kind: "refuse", code: "ANSWER_TOO_SHORT", questionIds: ["b"] },
    );
  }
});

await test("why an answer is incomplete: not answered, too short, or nothing missing", () => {
  assert.equal(incompleteReason(item("a", false)), "not_answered");
  assert.equal(incompleteReason(item("a", true, "blank")), "not_answered");
  assert.equal(incompleteReason(item("a", true, "too_short")), "too_short");
  assert.equal(incompleteReason(item("a", true, "ok")), null);
  assert.equal(incompleteReason(item("a", true)), null);
  // Too long is wrong, not missing.
  assert.equal(incompleteReason(item("a", true, "too_long")), null);
});

await test("submit anyway records a blank answer for each question with nothing saved", () => {
  const items = [
    { questionId: "a", saved: true },
    { questionId: "b", saved: false },
    { questionId: "c", saved: false },
  ];
  assert.deepEqual(
    blankAnswersToRecord(items, {
      requireComplete: true,
      allowIncomplete: true,
    }),
    ["b", "c"],
  );
  // A plain submit never gets this far with a gap, and time running out
  // keeps today's behaviour: nothing is recorded for it.
  assert.deepEqual(
    blankAnswersToRecord(items, {
      requireComplete: true,
      allowIncomplete: false,
    }),
    [],
  );
  assert.deepEqual(
    blankAnswersToRecord(items, {
      requireComplete: false,
      allowIncomplete: true,
    }),
    [],
  );
});
