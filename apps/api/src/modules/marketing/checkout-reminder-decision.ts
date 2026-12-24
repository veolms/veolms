import type { CheckoutReminderSkipReason } from "@veolms/contracts";

/**
 * Whether a checkout reminder goes out now, waits, or is skipped for good
 * (docs/prd/checkout-reminders-v1.md §5.3). Pure: the facts are read in one
 * query (checkout-reminder-facts.ts) just before sending.
 */

export interface CheckoutReminderFacts {
  step: 1 | 2;
  /** When the row was queued. */
  queuedAt: Date;
  /** When the automation was last switched on (step 1's row). */
  enabledAt: Date | null;
  /** Step 1's row is active. */
  automationActive: boolean;
  /** Step 1 always; step 2 while the plan has a second step. */
  stepEnabled: boolean;
  /** Order created_at plus this step's wait, before quiet hours. */
  stepDueAt: Date;
  audience: "ok" | "opted_out" | "suppressed";
  order: { status: string; totalAmount: number } | null;
  /** Active access to any course on the order. */
  enrolled: boolean;
  /** A newer order by the same person for the course, in any status. */
  newerOrderForCourse: boolean;
  /** A bank transfer awaiting staff on this or a newer same-course order. */
  manualPaymentPending: boolean;
  /** A payment being taken for this order now, or a window opened < 15 min ago. */
  paymentInFlight: boolean;
  /** Published, not deleted, and sold for a price. */
  courseAvailable: boolean;
  /** Step 1's row, for step 2. */
  step1: { status: string; skipReason: string | null } | null;
  /** Checkout reminders sent to the person in the last 24 h. */
  sentToUserLast24h: number;
  /** A reminder for another order of the course sent in the last 7 days. */
  sentForCourseOtherOrderLast7d: boolean;
}

export type CheckoutReminderDecision =
  | { kind: "send" }
  | { kind: "defer" }
  | { kind: "skip"; reason: CheckoutReminderSkipReason };

/** Reasons that end the whole run: every other step is skipped with them. */
export const WHOLE_ORDER_REASONS: ReadonlySet<CheckoutReminderSkipReason> =
  new Set<CheckoutReminderSkipReason>([
    "purchased",
    "enrolled",
    "superseded",
    "order_invalid",
    "course_unavailable",
    "opted_out",
    "suppressed",
  ]);

/** How long a payment in progress may hold a step back. */
const PAYMENT_WAIT_LIMIT_MS = 48 * 3_600_000;
/** At most this many checkout reminders to one person a day (D5). */
const MAX_PER_USER_PER_DAY = 2;

const PURCHASED_STATUSES = new Set(["paid", "partially_refunded", "refunded"]);
/** A step 1 skipped for these leaves step 2 free to go. */
const STEP1_NON_TERMINAL = new Set(["frequency_cap", "paused"]);

const skip = (
  reason: CheckoutReminderSkipReason,
): CheckoutReminderDecision => ({
  kind: "skip",
  reason,
});

/** The checks in the spec's order; the first that matches decides. */
export function decideCheckoutReminder(
  facts: CheckoutReminderFacts,
  now: Date,
): CheckoutReminderDecision {
  if (
    !facts.automationActive ||
    !facts.stepEnabled ||
    (facts.enabledAt !== null &&
      facts.queuedAt.getTime() < facts.enabledAt.getTime())
  ) {
    return skip("paused");
  }
  if (facts.audience !== "ok") return skip(facts.audience);
  if (!facts.order || facts.order.totalAmount <= 0) {
    return skip("order_invalid");
  }
  if (PURCHASED_STATUSES.has(facts.order.status)) return skip("purchased");
  if (facts.enrolled) return skip("enrolled");
  if (facts.newerOrderForCourse) return skip("superseded");
  if (facts.manualPaymentPending || facts.paymentInFlight) {
    return now.getTime() >= facts.stepDueAt.getTime() + PAYMENT_WAIT_LIMIT_MS
      ? skip("payment_in_flight")
      : { kind: "defer" };
  }
  if (!facts.courseAvailable) return skip("course_unavailable");
  if (
    facts.step === 2 &&
    facts.step1?.status === "skipped" &&
    !STEP1_NON_TERMINAL.has(facts.step1.skipReason ?? "")
  ) {
    return skip("step1_terminal");
  }
  if (
    facts.sentToUserLast24h >= MAX_PER_USER_PER_DAY ||
    facts.sentForCourseOtherOrderLast7d
  ) {
    return skip("frequency_cap");
  }
  return { kind: "send" };
}
