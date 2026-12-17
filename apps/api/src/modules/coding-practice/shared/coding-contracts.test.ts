import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CODING_CHECKED_EVENT,
  CODING_LIMITS,
  attemptEnvelopeSchema,
  codingCheckedEventSchema,
  submitCodingResponseSchema,
} from "@veolms/contracts";

const id = "0192f8a0-0000-7000-8000-000000000001";

test("an attempt envelope with an extra field is refused", () => {
  const envelope = { v: 1, kid: "k1", epk: "a", iv: "b", tag: "c", ct: "d" };
  assert.ok(attemptEnvelopeSchema.safeParse(envelope).success);
  assert.ok(!attemptEnvelopeSchema.safeParse({ ...envelope, x: 1 }).success);
});

test("a submit answer without check is refused", () => {
  const answer = {
    submissionId: id,
    attemptId: null,
    passed: false,
    passedCount: 0,
    totalCount: 0,
    firstPass: false,
    state: {
      attempts: 0,
      failedAttempts: 0,
      passed: false,
      firstPassedAt: null,
      solutionViewed: false,
      solutionAvailable: false,
      bestSolveSeconds: null,
    },
  };
  assert.ok(!submitCodingResponseSchema.safeParse(answer).success);
  const check = {
    status: "checking",
    clientPassed: true,
    agreed: null,
    serverNodeVersion: null,
    results: [],
  };
  assert.ok(submitCodingResponseSchema.safeParse({ ...answer, check }).success);
});

test("attemptsPerHour is 120 and keptEditorAttempts is 500", () => {
  assert.equal(CODING_LIMITS.attemptsPerHour, 120);
  assert.equal(CODING_LIMITS.keptEditorAttempts, 500);
});

test("the coding.checked event has a name and a strict shape", () => {
  assert.equal(CODING_CHECKED_EVENT, "coding.checked");
  const event = { assignmentId: id, submissionId: id, attemptId: null };
  assert.ok(codingCheckedEventSchema.safeParse(event).success);
  assert.ok(!codingCheckedEventSchema.safeParse({ ...event, x: 1 }).success);
});
