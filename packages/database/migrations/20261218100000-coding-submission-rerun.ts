import { sql, type Kysely } from "kysely";

/**
 * Whether the server itself ran the checker for a submission (18 Dec 2026).
 * Rows from before stay false: those verdicts were the learner's own report.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table coding_submissions
      add column if not exists server_rerun boolean not null default false
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table coding_submissions drop column if exists server_rerun
  `.execute(database);
}
