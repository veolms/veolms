import { sql, type Kysely } from "kysely";

/**
 * A creator's own "This course includes" options (Edit Course, 11 Dec 2026):
 * lines written once with "Write your own line" and offered on every course
 * that creator edits. Picking one copies its words into `course_includes`,
 * so an option changed or deleted later leaves those courses as they are.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    create table if not exists course_include_options (
      id uuid primary key,
      owner_id uuid not null references users (id) on delete cascade,
      text varchar(255) not null,
      detail varchar(255),
      icon varchar(100),
      color varchar(16),
      created_at timestamptz not null default current_timestamp,
      updated_at timestamptz not null default current_timestamp
    )
  `.execute(database);
  await sql`
    create index if not exists course_include_options_owner
      on course_include_options (owner_id, created_at)
  `.execute(database);
  // One option per title for each creator: a course line with that title is
  // that option on the course.
  await sql`
    create unique index if not exists course_include_options_owner_text
      on course_include_options (owner_id, lower(text))
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`drop table if exists course_include_options`.execute(database);
}
