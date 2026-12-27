import { sql, type Kysely } from "kysely";

/**
 * `task_events.was`: who had a task, who had given it and who had forwarded it
 * before an assigned or forwarded event, so that its Undo puts them back.
 * Older events have none, and an older server leaves it empty.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`alter table task_events add column if not exists was jsonb`.execute(
    database,
  );
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`alter table task_events drop column if exists was`.execute(
    database,
  );
}
