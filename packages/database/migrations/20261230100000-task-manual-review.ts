import { sql, type Kysely } from "kysely";

/**
 * A fourth task state between Doing and Done: "Manual review", finished and
 * waiting to be tested by hand. Going back moves such tasks to Doing first:
 * the old rule does not take them.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table tasks
      drop constraint if exists tasks_status_valid,
      add constraint tasks_status_valid
        check (status in ('todo', 'doing', 'review', 'done'))
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`
    update tasks
    set status = 'doing', status_changed_at = current_timestamp
    where status = 'review'
  `.execute(database);
  await sql`
    alter table tasks
      drop constraint if exists tasks_status_valid,
      add constraint tasks_status_valid
        check (status in ('todo', 'doing', 'done'))
  `.execute(database);
}
