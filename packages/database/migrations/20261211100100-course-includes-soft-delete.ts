import { sql, type Kysely } from "kysely";

/**
 * Course highlight lines are removed softly: `deleted_at` is set, and
 * Restore clears it again.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table course_includes
      add column if not exists deleted_at timestamptz
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table course_includes
      drop column if exists deleted_at
  `.execute(database);
}
