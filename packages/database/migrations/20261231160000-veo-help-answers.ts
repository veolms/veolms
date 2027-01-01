import { sql, type Kysely } from "kysely";

/**
 * Help answers the Veo Agent sends word for word. `draft` is what the team
 * writes; `live` is what an admin approved, and the only thing ever sent.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    create table if not exists veo_help_answers (
      id uuid primary key default gen_random_uuid(),
      draft jsonb not null,
      live jsonb,
      version integer not null default 1,
      approved_by uuid references users (id) on delete set null,
      approved_at timestamptz,
      created_by uuid references users (id) on delete set null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint veo_help_answers_approved_check
        check ((live is null) = (approved_at is null))
    )
  `.execute(database);
  await sql`
    create index if not exists veo_help_answers_live_idx
    on veo_help_answers using gin (lower(live ->> 'question') gin_trgm_ops)
    where live is not null
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`drop table if exists veo_help_answers`.execute(database);
}
