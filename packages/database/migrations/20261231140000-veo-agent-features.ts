import { sql, type Kysely } from "kysely";

/**
 * The switch of each AI part of the Veo Agent. A part with no row is off:
 * new ones start that way.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    create table if not exists veo_agent_features (
      feature text primary key,
      mode text not null
        constraint veo_agent_features_mode_check
        check (mode in ('off', 'trial', 'team', 'all')),
      updated_by uuid references users (id) on delete set null,
      updated_at timestamptz not null default now()
    )
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`drop table if exists veo_agent_features`.execute(database);
}
