import assert from "node:assert/strict";
import { test } from "node:test";

import {
  decideCheckoutReminder,
  WHOLE_ORDER_REASONS,
  type CheckoutReminderFacts,
} from "./checkout-reminder-decision.ts";

const HOUR = 3_600_000;
const NOW = new Date("2026-12-16T10:00:00Z");

/** Facts that decide `send`: each test changes one of them. */
function baseFacts(
  change: Partial<CheckoutReminderFacts> = {},
): CheckoutReminderFacts {
  return {
    step: 1,
    queuedAt: new Date(NOW.getTime() - 2 * HOUR),
    enabledAt: new Date(NOW.getTime() - 10 * 24 * HOUR),
    automationActive: true,
    stepEnabled: true,
    stepDueAt: new Date(NOW.getTime() - HOUR),
    audience: "ok",
    order: { status: "pending", totalAmount: 1000 },
    enrolled: false,
    newerOrderForCourse: false,
    manualPaymentPending: false,
    paymentInFlight: false,
    courseAvailable: true,
    step1: null,
    sentToUserLast24h: 0,
    sentForCourseOtherOrderLast7d: false,
    ...change,
  };
}

const skip = (reason: string) => ({ kind: "skip", reason });

void test("paused when queued before the automation was last switched on", () => {
  assert.deepEqual(
    decideCheckoutReminder(
      baseFacts({ enabledAt: new Date(NOW.getTime() - HOUR) }),
      NOW,
    ),
    skip("paused"),
  );
  assert.deepEqual(
    decideCheckoutReminder(baseFacts({ automationActive: false }), NOW),
    skip("paused"),
  );
});

void test("paused when step 2 is off", () => {
  assert.deepEqual(
    decideCheckoutReminder(baseFacts({ step: 2, stepEnabled: false }), NOW),
    skip("paused"),
  );
});

void test("opted out", () => {
  assert.deepEqual(
    decideCheckoutReminder(baseFacts({ audience: "opted_out" }), NOW),
    skip("opted_out"),
  );
});

void test("suppressed", () => {
  assert.deepEqual(
    decideCheckoutReminder(baseFacts({ audience: "suppressed" }), NOW),
    skip("suppressed"),
  );
});

void test("order gone or free is order_invalid", () => {
  assert.deepEqual(
    decideCheckoutReminder(baseFacts({ order: null }), NOW),
    skip("order_invalid"),
  );
  assert.deepEqual(
    decideCheckoutReminder(
      baseFacts({ order: { status: "pending", totalAmount: 0 } }),
      NOW,
    ),
    skip("order_invalid"),
  );
});

void test("paid, partly refunded and refunded are purchased", () => {
  for (const status of ["paid", "partially_refunded", "refunded"]) {
    assert.deepEqual(
      decideCheckoutReminder(
        baseFacts({ order: { status, totalAmount: 1000 } }),
        NOW,
      ),
      skip("purchased"),
      status,
    );
  }
});

void test("expired is still remindable", () => {
  for (const status of ["expired", "cancelled", "payment_failed"]) {
    assert.deepEqual(
      decideCheckoutReminder(
        baseFacts({ order: { status, totalAmount: 1000 } }),
        NOW,
      ),
      { kind: "send" },
      status,
    );
  }
});

void test("owning any course on the order is enrolled", () => {
  assert.deepEqual(
    decideCheckoutReminder(baseFacts({ enrolled: true }), NOW),
    skip("enrolled"),
  );
});

void test("a newer checkout for the course supersedes", () => {
  assert.deepEqual(
    decideCheckoutReminder(baseFacts({ newerOrderForCourse: true }), NOW),
    skip("superseded"),
  );
});

void test("a manual transfer awaiting staff defers, then gives up after 48 h", () => {
  const dueAt = new Date("2026-12-10T10:00:00Z");
  const facts = baseFacts({ manualPaymentPending: true, stepDueAt: dueAt });
  assert.deepEqual(
    decideCheckoutReminder(facts, new Date(dueAt.getTime() + 47 * HOUR)),
    { kind: "defer" },
  );
  assert.deepEqual(
    decideCheckoutReminder(facts, new Date(dueAt.getTime() + 48 * HOUR)),
    skip("payment_in_flight"),
  );
});

void test("a payment in flight defers", () => {
  assert.deepEqual(
    decideCheckoutReminder(baseFacts({ paymentInFlight: true }), NOW),
    { kind: "defer" },
  );
});

void test("unpublished or now-free course is course_unavailable", () => {
  assert.deepEqual(
    decideCheckoutReminder(baseFacts({ courseAvailable: false }), NOW),
    skip("course_unavailable"),
  );
});

void test("step 2 after step 1 was skipped as enrolled is step1_terminal", () => {
  assert.deepEqual(
    decideCheckoutReminder(
      baseFacts({
        step: 2,
        step1: { status: "skipped", skipReason: "enrolled" },
      }),
      NOW,
    ),
    skip("step1_terminal"),
  );
});

void test("step 2 after step 1 hit the frequency cap still sends", () => {
  for (const skipReason of ["frequency_cap", "paused"]) {
    assert.deepEqual(
      decideCheckoutReminder(
        baseFacts({ step: 2, step1: { status: "skipped", skipReason } }),
        NOW,
      ),
      { kind: "send" },
      skipReason,
    );
  }
  assert.deepEqual(
    decideCheckoutReminder(
      baseFacts({ step: 2, step1: { status: "sent", skipReason: null } }),
      NOW,
    ),
    { kind: "send" },
  );
});

void test("two reminders in 24 h caps the third", () => {
  assert.deepEqual(
    decideCheckoutReminder(baseFacts({ sentToUserLast24h: 1 }), NOW),
    { kind: "send" },
  );
  assert.deepEqual(
    decideCheckoutReminder(baseFacts({ sentToUserLast24h: 2 }), NOW),
    skip("frequency_cap"),
  );
});

void test("a reminder for another order of the same course this week caps", () => {
  assert.deepEqual(
    decideCheckoutReminder(
      baseFacts({ sentForCourseOtherOrderLast7d: true }),
      NOW,
    ),
    skip("frequency_cap"),
  );
});

void test("everything clear sends", () => {
  assert.deepEqual(decideCheckoutReminder(baseFacts(), NOW), {
    kind: "send",
  });
});

void test("the first matching check wins", () => {
  // Paused beats a purchase; a purchase beats a payment in flight.
  assert.deepEqual(
    decideCheckoutReminder(
      baseFacts({
        automationActive: false,
        order: { status: "paid", totalAmount: 1000 },
      }),
      NOW,
    ),
    skip("paused"),
  );
  assert.deepEqual(
    decideCheckoutReminder(
      baseFacts({
        paymentInFlight: true,
        order: { status: "paid", totalAmount: 1000 },
      }),
      NOW,
    ),
    skip("purchased"),
  );
});

void test("whole-order reasons end every step; per-step reasons do not", () => {
  assert.deepEqual([...WHOLE_ORDER_REASONS].sort(), [
    "course_unavailable",
    "enrolled",
    "opted_out",
    "order_invalid",
    "purchased",
    "superseded",
    "suppressed",
  ]);
});
