import assert from "node:assert/strict";
import { test } from "node:test";

import {
  applyQuietHours,
  checkoutReminderPlan,
  defaultSecondStep,
  withCheckoutReminderDefaults,
} from "./checkout-reminder-schedule.ts";

void test("a due time in the evening moves to 08:00 next morning", () => {
  assert.equal(
    applyQuietHours(
      new Date("2026-12-15T16:30:00Z"),
      "Asia/Kolkata",
    ).toISOString(),
    "2026-12-16T02:30:00.000Z",
  ); // 22:00 IST
});

void test("after midnight moves to 08:00 the same day", () => {
  assert.equal(
    applyQuietHours(
      new Date("2026-12-15T20:00:00Z"),
      "Asia/Kolkata",
    ).toISOString(),
    "2026-12-16T02:30:00.000Z",
  ); // 01:30 IST
});

void test("daytime and the 08:00 edge are left alone; 21:00 is quiet", () => {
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

void test("the night clocks spring forward lands on 08:00 local daylight time", () => {
  assert.equal(
    applyQuietHours(
      new Date("2026-03-08T06:30:00Z"),
      "America/New_York",
    ).toISOString(),
    "2026-03-08T12:00:00.000Z",
  );
});

void test("plan defaults: second step on at 24 h, quiet hours on", () => {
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

void test("settings saved before the second step never send it before the first", () => {
  // Saved as {wait: 48} with no secondStep: step 2 two hours after step 1.
  assert.deepEqual(checkoutReminderPlan({ wait: 48, courseId: null }), {
    step1Hours: 48,
    step2Hours: 50,
    quietHours: true,
  });
  assert.equal(
    checkoutReminderPlan({ wait: 22, courseId: null }).step2Hours,
    24,
  );
  // Past 168 hours there is no room for a second email: it is off.
  assert.equal(
    checkoutReminderPlan({ wait: 167, courseId: null }).step2Hours,
    null,
  );
  assert.deepEqual(defaultSecondStep(166), { enabled: true, wait: 168 });
});

void test("the defaults are written out for the editor", () => {
  assert.deepEqual(withCheckoutReminderDefaults({ wait: 48, courseId: null }), {
    wait: 48,
    courseId: null,
    secondStep: { enabled: true, wait: 50 },
    quietHours: true,
    coupon: null,
  });
  const saved = {
    wait: 1,
    courseId: null,
    secondStep: { enabled: false, wait: 30 },
    quietHours: false,
    coupon: { enabled: true, percentOff: 20, expiresHours: 48 },
  };
  assert.deepEqual(withCheckoutReminderDefaults(saved), saved);
});
