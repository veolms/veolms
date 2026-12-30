/** Which tables of the database a task changed. */
import { sql } from "kysely";

import type { FlowApp } from "../flows/setup/flow-app.ts";

/**
 * What every call writes about itself (who called, when, how often), and the
 * queue of events, which the server's own jobs work through at any moment.
 */
const BOOKKEEPING = new Set([
  "ai_connection_tokens",
  "ai_connections",
  "learner_codes",
  "outbox_events",
  "rate_limit_counters",
  "sessions",
  "veo_ai_tool_calls",
]);

export type Fingerprint = ReadonlyMap<string, string>;

/** One line per table that differs as soon as any row does. */
export async function fingerprint(
  database: FlowApp["database"],
): Promise<Fingerprint> {
  const { rows: tables } = await sql<{ name: string }>`
    select tablename as name from pg_tables where schemaname = 'public'
  `.execute(database);
  const each = tables
    .filter(({ name }) => !BOOKKEEPING.has(name))
    .map(
      ({ name }) => sql`
        select ${name}::text as name, count(*) || ':' || coalesce(
          md5(string_agg(md5(row::text), '' order by md5(row::text))), ''
        ) as print
        from ${sql.table(name)} as row`,
    );
  const { rows } = await sql<{ name: string; print: string }>`
    ${sql.join(each, sql` union all `)}
  `.execute(database);
  return new Map(rows.map((row) => [row.name, row.print]));
}

export const changedTables = (before: Fingerprint, after: Fingerprint) =>
  [...after]
    .filter(([name, print]) => before.get(name) !== print)
    .map(([name]) => name)
    .sort();
