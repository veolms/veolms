/**
 * The one place the API asks for the current instant.
 *
 * Production always uses `systemClock`. Tests inject a mutable clock through
 * `createApp` so a learning day can be moved without touching the machine's
 * clock, the database's `now()`, or any global `Date`.
 */
export interface Clock {
  /** The current instant. Callers must not mutate the returned Date. */
  now(): Date;
}

export const systemClock: Clock = {
  now: () => new Date(),
};

/** The calendar date of an instant in an IANA time zone, as `YYYY-MM-DD`. */
export function localDateInZone(instant: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(instant);
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `${value("year")}-${value("month")}-${value("day")}`;
}
