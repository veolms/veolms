import assert from "node:assert/strict";
import { test } from "node:test";
import type { AnswerLimitStatus } from "@veolms/contracts";
import { answerIssues, classifyGradedItems } from "./attempt.rules.ts";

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
