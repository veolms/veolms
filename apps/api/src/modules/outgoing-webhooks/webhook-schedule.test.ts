import assert from "node:assert/strict";
import { test } from "node:test";

import { secondsUntilRetry } from "./webhook-schedule.ts";

test("8 tries: at once, then 1 min, 5 min, 30 min, 2 h, 6 h, 12 h, 24 h", () => {
  const waits = [1, 2, 3, 4, 5, 6, 7, 8].map((failed) =>
    secondsUntilRetry(failed, 0, 0),
  );
  assert.deepEqual(waits, [60, 300, 1800, 7200, 21600, 43200, 86400, null]);
});

test("up to 10% longer at random, never shorter", () => {
  assert.equal(secondsUntilRetry(1, 0, 1), 66);
  for (let n = 0; n < 200; n += 1) {
    const wait = secondsUntilRetry(3)!;
    assert.ok(wait >= 1800 && wait <= 1980, String(wait));
  }
});

test("a receiver's own wish counts when it is longer", () => {
  assert.equal(secondsUntilRetry(1, 600, 0), 600);
  assert.equal(secondsUntilRetry(3, 600, 0), 1800);
  assert.equal(secondsUntilRetry(8, 600, 0), null, "but adds no tries");
});
