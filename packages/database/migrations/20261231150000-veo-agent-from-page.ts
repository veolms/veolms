import { sql, type Kysely } from "kysely";

/** The page a person was on before they wrote to the Veo Agent. */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table veo_agent_jobs add column if not exists from_page text
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table veo_agent_jobs drop column if exists from_page
  `.execute(database);
}
