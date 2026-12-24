import {
  marketingAutomationSettingsSchema,
  type CheckoutReminderSkipReason,
} from "@veolms/contracts";
import type { Database } from "@veolms/database";
import type { FastifyBaseLogger } from "fastify";
import type { Kysely } from "kysely";

import {
  decideCheckoutReminder,
  WHOLE_ORDER_REASONS,
} from "./checkout-reminder-decision.ts";
import { loadCheckoutReminderFacts } from "./checkout-reminder-facts.ts";
import { checkoutReminderPlan } from "./checkout-reminder-schedule.ts";
import * as repository from "./marketing.repository.ts";

/**
 * The last check before a checkout reminder (a queued row with an order)
 * goes out: read the facts, decide, and record a wait or a skip
 * (docs/prd/checkout-reminders-v1.md §5.3).
 */

/** A payment in progress is looked at again this much later. */
const DEFER_MS = 5 * 60 * 1000;

/** What one send pass did with checkout reminders, for its log line. */
export interface CheckoutReminderCycle {
  sent: number;
  deferred: number;
  skipped: Partial<Record<CheckoutReminderSkipReason, number>>;
}

export function newCheckoutReminderCycle(): CheckoutReminderCycle {
  return { sent: 0, deferred: 0, skipped: {} };
}

/** One line per pass that did anything; counts only, nobody named. */
export function logCheckoutReminderCycle(
  log: FastifyBaseLogger,
  cycle: CheckoutReminderCycle,
): void {
  if (
    cycle.sent === 0 &&
    cycle.deferred === 0 &&
    Object.keys(cycle.skipped).length === 0
  ) {
    return;
  }
  log.info(
    { job: "marketing-email", checkoutReminders: cycle },
    "Checkout reminders cycle",
  );
}

/** Step 1's email (it holds the settings) and the plan they make. */
export interface CheckoutReminderAutomation {
  step1: repository.MarketingEmailRow;
  plan: ReturnType<typeof checkoutReminderPlan>;
  /** The discount for step 2, when it is on. */
  coupon: { percentOff: number; expiresHours: number } | null;
}

/** Null when step 1 is gone or its settings cannot be read. */
export async function loadCheckoutReminderAutomation(
  database: Kysely<Database>,
): Promise<CheckoutReminderAutomation | null> {
  const step1 = await repository.findAutomationEmail(
    database,
    "checkout_reminder",
    1,
  );
  const settings = marketingAutomationSettingsSchema.safeParse(step1?.settings);
  if (!step1 || !settings.success) return null;
  const coupon = settings.data.coupon;
  return {
    step1,
    plan: checkoutReminderPlan(settings.data),
    coupon: coupon?.enabled
      ? { percentOff: coupon.percentOff, expiresHours: coupon.expiresHours }
      : null,
  };
}

/**
 * Whether the claimed reminder should be sent now. A wait puts it back for
 * five minutes without using up a try; a skip is final, and a reason that
 * ends the whole run skips the order's other pending steps with it.
 */
export async function checkCheckoutReminder(
  database: Kysely<Database>,
  {
    copy,
    key,
    automation,
    now,
    cycle,
  }: {
    copy: repository.ClaimedRecipient & { order_id: string };
    key: repository.RecipientLease;
    automation: CheckoutReminderAutomation | null;
    now: Date;
    cycle: CheckoutReminderCycle;
  },
): Promise<"send" | "deferred" | "skipped"> {
  const decision = automation
    ? decideCheckoutReminder(
        await loadCheckoutReminderFacts(
          database,
          copy,
          automation.plan,
          automation.step1,
          now,
        ),
        now,
      )
    : ({ kind: "skip", reason: "paused" } as const);

  if (decision.kind === "send") return "send";
  if (decision.kind === "defer") {
    await repository.markRecipient(database, key, {
      status: "pending",
      retryAt: new Date(now.getTime() + DEFER_MS),
      error: "Deferred: payment in progress",
      rewindAttempt: true,
    });
    cycle.deferred += 1;
    return "deferred";
  }

  const reason = decision.reason;
  await database.transaction().execute(async (trx) => {
    const marked = await repository.markRecipient(trx, key, {
      status: "skipped",
      error: `No longer needed: ${reason}`,
      skipReason: reason,
    });
    if (marked && WHOLE_ORDER_REASONS.has(reason)) {
      await repository.skipOtherSteps(trx, copy.order_id, reason);
    }
  });
  cycle.skipped[reason] = (cycle.skipped[reason] ?? 0) + 1;
  return "skipped";
}
