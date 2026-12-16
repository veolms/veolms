/** Plain-English words for the checkout reminder screens. No imports, so tests run it as is. */

const SKIP_LABELS: Readonly<Record<string, string>> = {
  purchased: "Bought the course",
  payment_in_flight: "Payment in progress",
  enrolled: "Already enrolled",
  superseded: "Started a newer checkout",
  order_invalid: "Order no longer valid",
  course_unavailable: "Course unavailable",
  opted_out: "Unsubscribed",
  suppressed: "Email suppressed",
  frequency_cap: "Too many reminders",
  paused: "Automation was paused",
  step1_terminal: "First reminder didn't send",
  migrated: "Replaced by the new reminder",
};

/** Why a reminder was skipped, in words; an unknown reason is shown as it came. */
export function skipReasonLabel(reason: string): string {
  return SKIP_LABELS[reason] ?? reason.replaceAll("_", " ");
}

/** The skipped counts as rows, biggest first (ties by label), zero counts left out. */
export function skipReasonRows(
  reasons: Readonly<Record<string, number>>,
): { reason: string; label: string; count: number }[] {
  return Object.entries(reasons)
    .filter(([, count]) => count > 0)
    .map(([reason, count]) => ({
      reason,
      label: skipReasonLabel(reason),
      count,
    }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

/** "N orders recovered within 7 days": the revenue line of a checkout reminder. */
export function recoveredOrdersText(orders: number): string {
  return `${orders} ${orders === 1 ? "order" : "orders"} recovered within 7 days`;
}

/** The second reminder as the schedule reads it: missing means on at 24 hours. */
export function secondReminderOf(
  settings: { secondStep?: { enabled: boolean; wait: number } } | null,
): { enabled: boolean; wait: number } {
  return settings?.secondStep ?? { enabled: true, wait: 24 };
}

/** Quiet hours are on unless the creator turned them off. */
export function quietHoursOn(
  settings: { quietHours?: boolean } | null,
): boolean {
  return settings?.quietHours ?? true;
}

/** The settings with the second reminder pushed out to at least two hours after the first. */
export function keepSecondReminderAfterFirst<
  T extends {
    wait: number;
    secondStep?: { enabled: boolean; wait: number };
  },
>(settings: T): T {
  const second = secondReminderOf(settings);
  const earliest = settings.wait + 2;
  if (second.wait >= earliest) return settings;
  return {
    ...settings,
    secondStep: { enabled: second.enabled, wait: Math.min(168, earliest) },
  };
}

/** The step 2 discount as the editor reads it: missing means off, 10% for 3 days. */
export function discountOf(
  settings: {
    coupon?: {
      enabled: boolean;
      percentOff: number;
      expiresHours: number;
    } | null;
  } | null,
): { enabled: boolean; percentOff: number; expiresHours: number } {
  return (
    settings?.coupon ?? { enabled: false, percentOff: 10, expiresHours: 72 }
  );
}

/** A typed number held to a range; null when it is not a whole number yet. */
export function wholeNumberWithin(
  text: string,
  min: number,
  max: number,
): number | null {
  if (!/^\d+$/u.test(text.trim())) return null;
  const value = Number(text);
  return value >= min && value <= max ? value : null;
}
