import { type MarketingAutomationSettings } from "@veolms/contracts";

/** The zone quiet hours use when an academy has none of its own. */
export const CHECKOUT_REMINDER_TIME_ZONE = "Asia/Kolkata";

/** Emails are held from this local hour (inclusive)... */
const QUIET_FROM_HOUR = 21;
/** ...until this one (exclusive). */
const QUIET_UNTIL_HOUR = 8;

interface LocalParts {
  year: number;
  month: number;
  day: number;
  hour: number;
}

function localParts(at: Date, timeZone: string): LocalParts {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
  }).formatToParts(at);
  const read = (type: string) =>
    Number(parts.find((part) => part.type === type)?.value);
  return {
    year: read("year"),
    month: read("month"),
    day: read("day"),
    hour: read("hour") % 24,
  };
}

/** The zone's offset from UTC at an instant, in milliseconds. */
function offsetAt(at: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  }).formatToParts(at);
  const read = (type: string) =>
    Number(parts.find((part) => part.type === type)?.value);
  const asUtc = Date.UTC(
    read("year"),
    read("month") - 1,
    read("day"),
    read("hour") % 24,
    read("minute"),
    read("second"),
  );
  return asUtc - Math.floor(at.getTime() / 1000) * 1000;
}

/** The instant a local wall time (on a given local date) happens. */
function localInstant(
  year: number,
  month: number,
  day: number,
  hour: number,
  timeZone: string,
): Date {
  const wall = Date.UTC(year, month - 1, day, hour, 0, 0);
  let instant = wall - offsetAt(new Date(wall), timeZone);
  // The offset can differ at the corrected instant (a clock change); settle it.
  instant = wall - offsetAt(new Date(instant), timeZone);
  return new Date(instant);
}

/**
 * A due time moved out of quiet hours: from 21:00 (inclusive) to 08:00
 * (exclusive) in the zone it waits until 08:00; any other time is unchanged.
 */
export function applyQuietHours(due: Date, timeZone: string): Date {
  const local = localParts(due, timeZone);
  if (local.hour >= QUIET_FROM_HOUR) {
    const next = new Date(Date.UTC(local.year, local.month - 1, local.day + 1));
    return localInstant(
      next.getUTCFullYear(),
      next.getUTCMonth() + 1,
      next.getUTCDate(),
      QUIET_UNTIL_HOUR,
      timeZone,
    );
  }
  if (local.hour < QUIET_UNTIL_HOUR) {
    return localInstant(
      local.year,
      local.month,
      local.day,
      QUIET_UNTIL_HOUR,
      timeZone,
    );
  }
  return due;
}

/** What a Finish your checkout automation sends and when, defaults filled in. */
export function checkoutReminderPlan(settings: MarketingAutomationSettings): {
  step1Hours: number;
  step2Hours: number | null;
  quietHours: boolean;
} {
  const second = settings.secondStep ?? defaultSecondStep(settings.wait);
  return {
    step1Hours: settings.wait,
    step2Hours: second.enabled ? second.wait : null,
    quietHours: settings.quietHours ?? true,
  };
}

/** The latest a second reminder may go, in hours after the checkout. */
const SECOND_STEP_MAX_HOURS = 168;
/** The least gap between the first and second reminder, in hours. */
const SECOND_STEP_GAP_HOURS = 2;

/**
 * The second reminder of settings saved without one (every academy that set
 * the automation up before it had two steps): on at 24 hours, or at least
 * two hours after the first, and off when that would be past 168 hours.
 * Never before the first.
 */
export function defaultSecondStep(step1Hours: number): {
  enabled: boolean;
  wait: number;
} {
  const wait = Math.max(24, step1Hours + SECOND_STEP_GAP_HOURS);
  return wait > SECOND_STEP_MAX_HOURS
    ? { enabled: false, wait: SECOND_STEP_MAX_HOURS }
    : { enabled: true, wait };
}

/**
 * Finish your checkout settings with every default the sender follows
 * written out, so the editor shows what will happen.
 */
export function withCheckoutReminderDefaults(
  settings: MarketingAutomationSettings,
): MarketingAutomationSettings {
  return {
    ...settings,
    secondStep: settings.secondStep ?? defaultSecondStep(settings.wait),
    quietHours: settings.quietHours ?? true,
    coupon: settings.coupon ?? null,
  };
}
