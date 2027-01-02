import type { DatabaseExecutor } from "@veolms/database";
import { sql } from "kysely";

/**
 * Known legacy-to-canonical aliases where Intl.resolvedOptions().timeZone
 * retains the legacy name (e.g. Asia/Calcutta in ICU/V8) rather than the
 * modern identifier recognized by PostgreSQL (Asia/Kolkata).
 */
const TIME_ZONE_ALIASES: Record<string, string> = {
  "Asia/Calcutta": "Asia/Kolkata",
};

/**
 * Which of these zone ids Postgres can bucket days in. JavaScript's `Intl`
 * accepts ids Postgres rejects ("CTT"), and `at time zone` throws on those.
 */
async function listSupportedTimeZones(
  database: DatabaseExecutor,
  candidates: readonly string[],
): Promise<string[]> {
  const result = await sql<{ name: string }>`
    select name from pg_timezone_names
    where name = any(${[...candidates]}::text[])
  `.execute(database);
  return result.rows.map((row) => row.name);
}

/**
 * The zone id to use in Postgres for what the client sent: the id itself
 * when Postgres knows it, else its canonical form ("US/Pacific" →
 * "America/Los_Angeles"), else null.
 */
export async function resolveSupportedTimeZone(
  database: DatabaseExecutor,
  timeZone: string,
): Promise<string | null> {
  const alias = TIME_ZONE_ALIASES[timeZone];
  const candidates = alias ? [alias, timeZone] : [timeZone];
  try {
    const canonical = new Intl.DateTimeFormat("en-US", {
      timeZone,
    }).resolvedOptions().timeZone;
    if (!candidates.includes(canonical)) candidates.push(canonical);
  } catch {
    return null;
  }
  const supported = await listSupportedTimeZones(database, candidates);
  return candidates.find((candidate) => supported.includes(candidate)) ?? null;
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

/**
 * The instant a local wall time (on a given local date) happens. A month or
 * day outside its range counts on from there: day 0 is the day before the 1st.
 */
export function localInstant(
  year: number,
  month: number,
  day: number,
  hour: number,
  timeZone: string,
): Date {
  const wall = Date.UTC(year, month - 1, day, hour, 0, 0);
  const first = wall - offsetAt(new Date(wall), timeZone);
  // The offset can differ at the corrected instant (a clock change); settle it.
  const offset = offsetAt(new Date(first), timeZone);
  const instant = wall - offset;
  // The clocks skip this time: the later of the two is after the change, so a
  // day without a midnight starts at its first moment, not the evening before.
  const skipped = offsetAt(new Date(instant), timeZone) !== offset;
  return new Date(skipped ? Math.max(first, instant) : instant);
}
