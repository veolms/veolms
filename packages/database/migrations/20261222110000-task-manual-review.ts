import { sql, type Kysely } from "kysely";

/** A fourth task state between Doing and Done: waiting to be tested by hand. */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table tasks
      drop constraint if exists tasks_status_valid
  `.execute(database);
  await sql`
    alter table tasks
      add constraint tasks_status_valid
      check (status in ('todo', 'doing', 'review', 'done'))
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`update tasks set status = 'doing' where status = 'review'`.execute(
    database,
  );
  await sql`
    alter table tasks
      drop constraint if exists tasks_status_valid
  `.execute(database);
  await sql`
    alter table tasks
      add constraint tasks_status_valid
      check (status in ('todo', 'doing', 'done'))
  `.execute(database);
}
