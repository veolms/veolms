import { test } from "node:test";
import assert from "node:assert/strict";
import { estimateProcessingSecondsLeft } from "./processing-estimate.ts";

const now = new Date("2026-12-18T10:10:00Z");
const startedAt = new Date("2026-12-18T10:00:00Z");

void test("a job a quarter done after 10 minutes has about 30 minutes left", () => {
  assert.equal(
    estimateProcessingSecondsLeft({
      status: "processing",
      progressPercent: 25,
      startedAt,
      now,
    }),
    1800,
  );
});

void test("never promises less than 10 seconds", () => {
  assert.equal(
    estimateProcessingSecondsLeft({
      status: "processing",
      progressPercent: 99,
      startedAt: new Date("2026-12-18T10:09:59Z"),
      now,
    }),
    10,
  );
});

void test("no estimate without progress, a start, or while not processing", () => {
  const base = { status: "processing", progressPercent: 40, startedAt, now };
  assert.equal(
    estimateProcessingSecondsLeft({ ...base, progressPercent: 0 }),
    null,
  );
  assert.equal(
    estimateProcessingSecondsLeft({ ...base, progressPercent: 100 }),
    null,
  );
  assert.equal(
    estimateProcessingSecondsLeft({ ...base, startedAt: null }),
    null,
  );
  assert.equal(
    estimateProcessingSecondsLeft({ ...base, status: "queued" }),
    null,
  );
  assert.equal(
    estimateProcessingSecondsLeft({ ...base, startedAt: now }),
    null,
  );
});
