import assert from "node:assert/strict";
import test from "node:test";

import { wholeCourseProgress } from "@veolms/contracts";

test("course progress is shown as a whole number that never misleads", () => {
  const shown = (percent: number) => wholeCourseProgress(percent);
  // Rounded down.
  assert.equal(shown(14.46), 14);
  assert.equal(shown(14.99), 14);
  // 100 only when the course is really complete.
  assert.equal(shown(99.99), 99);
  assert.equal(shown(100), 100);
  assert.equal(shown(120), 100);
  // Any progress at all is at least 1.
  assert.equal(shown(0.004), 1);
  assert.equal(shown(0.99), 1);
  // None is none.
  assert.equal(shown(0), 0);
  assert.equal(shown(-3), 0);
  assert.equal(shown(Number.NaN), 0);
});
