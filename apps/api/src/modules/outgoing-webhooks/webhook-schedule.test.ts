import assert from "node:assert/strict";
import { test } from "node:test";

import {
  hasFailedTooLong,
  nextRest,
  secondsUntilRetry,
} from "./webhook-schedule.ts";

await test("8 tries: at once, then 1 min, 5 min, 30 min, 2 h, 6 h, 12 h, 24 h", () => {
  const waits = [1, 2, 3, 4, 5, 6, 7, 8].map((failed) =>
    secondsUntilRetry(failed, 0, 0),
  );
  assert.deepEqual(waits, [60, 300, 1800, 7200, 21600, 43200, 86400, null]);
});

await test("up to 10% longer at random, never shorter", () => {
  assert.equal(secondsUntilRetry(1, 0, 1), 66);
  for (let n = 0; n < 200; n += 1) {
    const wait = secondsUntilRetry(3)!;
    assert.ok(wait >= 1800 && wait <= 1980, String(wait));
  }
});

await test("a receiver's own wish counts when it is longer", () => {
  assert.equal(secondsUntilRetry(1, 600, 0), 600);
  assert.equal(secondsUntilRetry(3, 600, 0), 1800);
  assert.equal(secondsUntilRetry(8, 600, 0), null, "but adds no tries");
});

await test("rests of 1, 2, 5, 15 and then always 30 minutes; longer when asked", () => {
  const rests: number[] = [];
  let step = 0;
  for (let n = 0; n < 7; n += 1) {
    const rest = nextRest(step);
    step = rest.step;
    rests.push(rest.seconds / 60);
  }
  assert.deepEqual(rests, [1, 2, 5, 15, 30, 30, 30]);
  assert.equal(nextRest(0, 3600).seconds, 3600);
  assert.equal(nextRest(4, 60).seconds, 1800);
});

await test("too long: 5 days without a success, and at least 10 tries", () => {
  const now = new Date("2026-12-29T00:00:00Z");
  const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000);
  assert.equal(hasFailedTooLong(daysAgo(5), 10, now), true);
  assert.equal(hasFailedTooLong(daysAgo(30), 9, now), false);
  assert.equal(hasFailedTooLong(daysAgo(4.99), 500, now), false);
});
