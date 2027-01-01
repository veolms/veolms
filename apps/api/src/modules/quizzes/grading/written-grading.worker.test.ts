import assert from "node:assert/strict";
import { test } from "node:test";
import { retryDelayMs } from "./written-grading.worker.ts";

void test("a failed scoring waits 1, 2, 4 … minutes, at most an hour", () => {
  assert.equal(retryDelayMs(0), 60_000);
  assert.equal(retryDelayMs(1), 120_000);
  assert.equal(retryDelayMs(3), 8 * 60_000);
  assert.equal(retryDelayMs(10), 60 * 60_000);
});
