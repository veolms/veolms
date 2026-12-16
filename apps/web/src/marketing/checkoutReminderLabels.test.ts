// Run: node --test apps/web/src/marketing/checkoutReminderLabels.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  quietHoursOn,
  keepSecondReminderAfterFirst,
  recoveredOrdersText,
  secondReminderOf,
  skipReasonLabel,
  skipReasonRows,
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
