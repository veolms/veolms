import { sql, type Kysely } from "kysely";

/**
 * When the server stored a submission (18 Dec 2026). An attempt made offline
 * keeps the learner's own time in `created_at`; the day the server waits for
 * a check before giving up counts from this one. Older rows start now.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table coding_submissions
      add column if not exists received_at timestamptz not null default now()
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table coding_submissions drop column if exists received_at
  `.execute(database);
}
