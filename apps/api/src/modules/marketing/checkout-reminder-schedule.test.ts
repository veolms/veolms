import assert from "node:assert/strict";
import { test } from "node:test";

import {
  applyQuietHours,
  checkoutReminderPlan,
} from "./checkout-reminder-schedule.ts";

test("a due time in the evening moves to 08:00 next morning", () => {
  assert.equal(
    applyQuietHours(
      new Date("2026-12-15T16:30:00Z"),
      "Asia/Kolkata",
    ).toISOString(),
    "2026-12-16T02:30:00.000Z",
  ); // 22:00 IST
});

test("after midnight moves to 08:00 the same day", () => {
  assert.equal(
    applyQuietHours(
      new Date("2026-12-15T20:00:00Z"),
      "Asia/Kolkata",
    ).toISOString(),
    "2026-12-16T02:30:00.000Z",
  ); // 01:30 IST
});

test("daytime and the 08:00 edge are left alone; 21:00 is quiet", () => {
  assert.equal(
    applyQuietHours(
      new Date("2026-12-15T10:00:00Z"),
      "Asia/Kolkata",
    ).toISOString(),
    "2026-12-15T10:00:00.000Z",
  );
  assert.equal(
    applyQuietHours(
      new Date("2026-12-16T02:30:00Z"),
      "Asia/Kolkata",
    ).toISOString(),
    "2026-12-16T02:30:00.000Z",
  );
  assert.equal(
    applyQuietHours(
      new Date("2026-12-15T15:30:00Z"),
      "Asia/Kolkata",
    ).toISOString(),
    "2026-12-16T02:30:00.000Z",
  );
});

test("the night clocks spring forward lands on 08:00 local daylight time", () => {
  assert.equal(
    applyQuietHours(
      new Date("2026-03-08T06:30:00Z"),
      "America/New_York",
    ).toISOString(),
    "2026-03-08T12:00:00.000Z",
  );
});

test("plan defaults: second step on at 24 h, quiet hours on", () => {
  assert.deepEqual(checkoutReminderPlan({ wait: 1, courseId: null }), {
    step1Hours: 1,
    step2Hours: 24,
    quietHours: true,
  });
  assert.equal(
    checkoutReminderPlan({
      wait: 1,
      courseId: null,
      secondStep: { enabled: false, wait: 24 },
    }).step2Hours,
    null,
  );
});
