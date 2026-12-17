// Run: node --test apps/web/src/marketing/checkoutReminderLabels.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  discountOf,
  quietHoursOn,
  keepSecondReminderAfterFirst,
  recoveredOrdersText,
  secondReminderOf,
  skipReasonLabel,
  skipReasonRows,
  wholeNumberWithin,
} from "./checkoutReminderLabels.ts";

test("skip reasons read as plain words", () => {
  assert.equal(skipReasonLabel("purchased"), "Bought the course");
  assert.equal(skipReasonLabel("step1_terminal"), "First reminder didn't send");
  assert.equal(skipReasonLabel("something_new"), "something new");
});

test("skipped rows are biggest first and leave out zeros", () => {
  assert.deepEqual(
    skipReasonRows({ enrolled: 1, purchased: 4, paused: 0, superseded: 1 }),
    [
      { reason: "purchased", label: "Bought the course", count: 4 },
      { reason: "enrolled", label: "Already enrolled", count: 1 },
      { reason: "superseded", label: "Started a newer checkout", count: 1 },
    ],
  );
});

test("recovered orders are counted in words", () => {
  assert.equal(recoveredOrdersText(1), "1 order recovered within 7 days");
  assert.equal(recoveredOrdersText(0), "0 orders recovered within 7 days");
});

test("a missing second reminder or quiet hours setting means on", () => {
  assert.deepEqual(secondReminderOf({}), { enabled: true, wait: 24 });
  assert.deepEqual(
    secondReminderOf({ secondStep: { enabled: false, wait: 30 } }),
    {
      enabled: false,
      wait: 30,
    },
  );
  assert.equal(quietHoursOn(null), true);
  assert.equal(quietHoursOn({ quietHours: false }), false);
});

test("a later first reminder pushes the second one out of its way", () => {
  assert.deepEqual(
    keepSecondReminderAfterFirst({
      wait: 30,
      secondStep: { enabled: true, wait: 24 },
    }),
    { wait: 30, secondStep: { enabled: true, wait: 32 } },
  );
  const fine = { wait: 1, secondStep: { enabled: false, wait: 24 } };
  assert.equal(keepSecondReminderAfterFirst(fine), fine);
});

test("a first reminder too late for a second one turns the second off", () => {
  for (const wait of [167, 168]) {
    assert.deepEqual(
      keepSecondReminderAfterFirst({
        wait,
        secondStep: { enabled: true, wait: 168 },
      }),
      { wait, secondStep: { enabled: false, wait: 168 } },
    );
  }
  assert.deepEqual(
    keepSecondReminderAfterFirst({
      wait: 166,
      secondStep: { enabled: true, wait: 24 },
    }),
    { wait: 166, secondStep: { enabled: true, wait: 168 } },
  );
});

test("settings saved without a second reminder never put it before the first", () => {
  assert.deepEqual(secondReminderOf({ wait: 48 }), { enabled: true, wait: 50 });
  assert.deepEqual(secondReminderOf({ wait: 1 }), { enabled: true, wait: 24 });
  assert.deepEqual(secondReminderOf({ wait: 167 }), {
    enabled: false,
    wait: 168,
  });
});

test("the step 2 discount is off until set, and typed numbers wait for a whole in-range value", () => {
  assert.deepEqual(discountOf(null), {
    enabled: false,
    percentOff: 10,
    expiresHours: 72,
  });
  assert.equal(
    discountOf({ coupon: { enabled: true, percentOff: 25, expiresHours: 48 } })
      .percentOff,
    25,
  );
  assert.equal(wholeNumberWithin("30", 5, 50), 30);
  assert.equal(wholeNumberWithin("3", 5, 50), null, "on the way to 30");
  assert.equal(wholeNumberWithin("", 5, 50), null);
  assert.equal(wholeNumberWithin("2.5", 5, 50), null);
  assert.equal(wholeNumberWithin("51", 5, 50), null);
});
