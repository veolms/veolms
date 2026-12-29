import { sql, type Kysely } from "kysely";

/**
 * The access a purchase gave, exactly as it was before a refund that waits
 * at the gateway held it. `access_grants` and `enrollments` have one row per
 * learner and course, and while the refund waits another source (a linked
 * course, staff, another order) may write over it. A refund that fails gives
 * it back from here; one that completes deletes it. One row per order and
 * course, and only while a refund waits.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    create table if not exists refund_held_access (
      order_id uuid not null references orders (id) on delete cascade,
      course_id uuid not null references courses (id) on delete cascade,
      user_id uuid not null references users (id) on delete cascade,
      source text not null,
      valid_from timestamptz not null,
      valid_until timestamptz,
      extended_at timestamptz,
      enrollment_source text,
      access_starts_at timestamptz,
      access_expires_at timestamptz,
      taken_away_at timestamptz,
      created_at timestamptz not null default current_timestamp,
      primary key (order_id, course_id)
    )
  `.execute(database);

  // Staff taking a course from a learner, and deleting either of them.
  await sql`
    create index if not exists idx_refund_held_access_user_course
      on refund_held_access (user_id, course_id)
  `.execute(database);
  await sql`
    create index if not exists idx_refund_held_access_course
      on refund_held_access (course_id)
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`drop table if exists refund_held_access`.execute(database);
}
