import { sql, type Kysely } from "kysely";

/**
 * A lab submit from the VS Code extension is stored first as "checking"
 * and becomes a pass only after the server re-runs the checker
 * (17 Dec 2026). Every existing row stays "checked, from the website".
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table coding_submissions
      add column if not exists status text not null default 'checked',
      add column if not exists attempt_id uuid,
      add column if not exists source text not null default 'website',
      add column if not exists client_passed boolean,
      add column if not exists client_results jsonb,
      add column if not exists server_node_version text,
      add column if not exists checked_at timestamptz,
      add column if not exists check_tries integer not null default 0,
      add column if not exists check_next_at timestamptz,
      add column if not exists check_lease_until timestamptz,
      add column if not exists check_error text,
      add constraint coding_submissions_status_check
        check (status in ('checking', 'checked', 'error')),
      add constraint coding_submissions_source_check
        check (source in ('website', 'editor'))
  `.execute(database);
  await sql`
    create unique index if not exists idx_coding_submissions_attempt
      on coding_submissions (attempt_id) where attempt_id is not null
  `.execute(database);
  await sql`
    create index if not exists idx_coding_submissions_checking
      on coding_submissions (check_next_at) where status = 'checking'
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`drop index if exists idx_coding_submissions_checking`.execute(
    database,
  );
  await sql`drop index if exists idx_coding_submissions_attempt`.execute(
    database,
  );
  await sql`
    alter table coding_submissions
      drop constraint if exists coding_submissions_status_check,
      drop constraint if exists coding_submissions_source_check,
      drop column if exists status,
      drop column if exists attempt_id,
      drop column if exists source,
      drop column if exists client_passed,
      drop column if exists client_results,
      drop column if exists server_node_version,
      drop column if exists checked_at,
      drop column if exists check_tries,
      drop column if exists check_next_at,
      drop column if exists check_lease_until,
      drop column if exists check_error
  `.execute(database);
}
