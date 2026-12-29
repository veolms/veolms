import { sql, type Kysely } from "kysely";

/**
 * The lab a comment or question is about (the VS Code extension's clues and
 * questions). A removed lab leaves its posts in the lesson's discussion.
 * Nullable, so the old code keeps working between the migration and the
 * restart.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table learning_threads
      add column if not exists coding_assignment_id uuid
        references coding_assignments (id) on delete set null
  `.execute(database);
  await sql`
    create index if not exists learning_threads_lab_idx
      on learning_threads (coding_assignment_id, created_at)
      where coding_assignment_id is not null
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`drop index if exists learning_threads_lab_idx`.execute(database);
  await sql`
    alter table learning_threads
      drop column if exists coding_assignment_id
  `.execute(database);
}
