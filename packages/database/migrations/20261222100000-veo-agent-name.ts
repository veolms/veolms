import { sql, type Kysely } from "kysely";

/** The agent is called "Veo Agent" now, for the team and for learners. */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    update users set display_name = 'Veo Agent'
    where id = '00000000-0000-4000-a000-000000000002'
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`
    update users set display_name = 'VeoLMS Agent'
    where id = '00000000-0000-4000-a000-000000000002'
  `.execute(database);
}
