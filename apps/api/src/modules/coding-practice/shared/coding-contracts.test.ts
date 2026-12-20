import assert from "node:assert/strict";
import { test } from "node:test";
import { generateSealingKeyPair, sealAttempt } from "@veolms/code-checker/seal";
import {
  ATTEMPT_REQUEST_MAX_BYTES,
  CODING_CHECKED_EVENT,
  CODING_LIMITS,
  attemptEnvelopeSchema,
  attemptPlainSchema,
  sendAttemptRequestSchema,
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
  const full = { ...answer, check, rerun: false };
  assert.ok(submitCodingResponseSchema.safeParse(full).success);
  // An older server leaves rerun out: read as "not re-run", never refused.
  const old = submitCodingResponseSchema.safeParse({ ...answer, check });
  assert.ok(old.success);
  assert.equal(old.data.rerun, false);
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

test("the largest attempt the server accepts, full of NULs, still fits the envelope and the request limit", () => {
  const half = CODING_LIMITS.maxSubmissionBytes / 2;
  const plain = attemptPlainSchema.parse({
    attemptId: id,
    assignmentId: id,
    versionId: id,
    suiteHash: "h".repeat(128),
    // NUL is one byte of code but six characters of JSON (\u0000).
    files: ["a.js", "b.js"].map((path) => ({
      path,
      content: "\u0000".repeat(half),
    })),
    results: Array.from({ length: CODING_LIMITS.maxTests }, () => ({
      id: "t".repeat(64),
      passed: false,
      ms: 60_000,
      message: "\u0000".repeat(500),
    })),
    durationMs: 600_000,
    madeAt: new Date().toISOString(),
    nodeVersion: "v".repeat(40),
  });
  const pair = generateSealingKeyPair();
  const request = { envelope: sealAttempt(plain, { kid: "k1", ...pair }) };
  assert.ok(sendAttemptRequestSchema.safeParse(request).success);
  assert.ok(JSON.stringify(request).length <= ATTEMPT_REQUEST_MAX_BYTES);
});
