import assert from "node:assert/strict";
import { test } from "node:test";
import { totalsFor } from "./attempt.finish.ts";

void test("partial credit counts toward the pass mark", () => {
  // Two 3-point written answers: one half right (1.5), one a quarter (0.75)
  // plus a 1-point choice question wrong: 2.25 of 7.
  const low = totalsFor([3, 3, 1], [1.5, 0.75, 0], 60);
  assert.equal(low.maxScore, 7);
  assert.equal(low.score, 2.25);
  assert.equal(low.passed, false);
  // 2.5 + 1 of 6 is 58.33%: not a pass at 60%.
  const near = totalsFor([5, 1], [2.5, 1], 60);
  assert.equal(Math.round(near.percentage * 100) / 100, 58.33);
  assert.equal(near.passed, false);
  // 3.75 + 1 of 6 is 79.17%: a pass.
  assert.equal(totalsFor([5, 1], [3.75, 1], 60).passed, true);
});

void test("a quiz with no points scores 0%", () => {
  const empty = totalsFor([], [], 60);
  assert.equal(empty.percentage, 0);
  assert.equal(empty.passed, false);
});
