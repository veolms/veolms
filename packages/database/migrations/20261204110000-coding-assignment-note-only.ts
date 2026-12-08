import { sql, type Kysely } from "kysely";

/**
 * A lab made inside a lesson's notes lives only there: learners do not find
 * it in the lesson's lab list, the course practice list or the lab counts,
 * and it is never required. It stays a normal assignment so drafts,
 * submissions and learning credit work.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table coding_assignments
      add column if not exists note_only boolean not null default false
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`alter table coding_assignments drop column if exists note_only`.execute(
    database,
  );
}
