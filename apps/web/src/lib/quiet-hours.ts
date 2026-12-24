import type { NotificationQuietHoursState } from "@veolms/contracts";

/** A recurring schedule in minutes since midnight. */
export interface QuietHoursSchedule {
  start: number;
  end: number;
  enabled: boolean;
}

/** Minutes since midnight in a wall-clock time zone. */
export function nowMinutes(date: Date, timeZone?: string): number {
  if (timeZone) {
    try {
      const parts = new Intl.DateTimeFormat("en-GB", {
        timeZone,
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23",
      }).formatToParts(date);
      const read = (type: Intl.DateTimeFormatPartTypes) =>
        Number(parts.find((part) => part.type === type)?.value ?? 0);
      return (
        read("hour") * 60 +
        read("minute") +
        (read("second") + date.getMilliseconds() / 1000) / 60
      );
    } catch {
      // Invalid zone from an API edge case: fall back to device time.
    }
  }
  return date.getHours() * 60 + date.getMinutes() + date.getSeconds() / 60;
}

/** Whether `date` falls inside the quiet window (crossing midnight ok). */
export function isQuietAt(
  date: Date,
  schedule: QuietHoursSchedule,
  timeZone?: string,
): boolean {
  if (!schedule.enabled) return false;
  const minutes = nowMinutes(date, timeZone);
  const { start, end } = schedule;
  if (start === end) return false;
  return start < end
    ? minutes >= start && minutes < end
    : minutes >= start || minutes < end;
}

function toMinutes(time: string): number {
  const [hours = 0, minutes = 0] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

/**
 * Whether the account's quiet hours are on at `now`, worked out from the
 * saved times: the state's own `active` is only true for when it was read.
 */
export function isAccountQuiet(
  { schedule, override, windowEndsAt }: NotificationQuietHoursState,
  now = new Date(),
): boolean {
  if (!schedule) return false;
  if (override && now.getTime() < Date.parse(override.expiresAt)) return false;
  // A window the server says is running lasts until its own end, also when
  // the clocks go back and the end time comes round twice.
  if (windowEndsAt && now.getTime() < Date.parse(windowEndsAt)) return true;
  return isQuietAt(
    now,
    {
      start: toMinutes(schedule.startTime),
      end: toMinutes(schedule.endTime),
      enabled: schedule.enabled,
    },
    schedule.timezone,
  );
}
