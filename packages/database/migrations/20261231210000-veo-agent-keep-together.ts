import { sql, type Kysely } from "kysely";

/** They said that what the Veo Agent split up is one request. */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table veo_agent_jobs
      add column if not exists keep_together boolean not null default false
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table veo_agent_jobs drop column if exists keep_together
  `.execute(database);
}
