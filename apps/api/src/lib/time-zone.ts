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
