import { sql, type Kysely } from "kysely";

/**
 * Taking a quiz off a lesson, or deleting a quiz, no longer erases what
 * learners did. The quiz-to-lesson link is marked removed instead
 * (`deleted_at`) and its attempts, answers and scores stay.
 *
 * A lesson may have only one live link, so the old unique constraint on
 * `lesson_id` becomes a unique index over live links only. That lets a lesson
 * whose quiz was removed take a new quiz. Existing rows stay live (null).
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  // The migrator already runs each migration inside one transaction.
  await sql`
    alter table quiz_assignments
      add column if not exists deleted_at timestamptz
  `.execute(database);
  await sql`
    alter table quiz_assignments
      drop constraint if exists quiz_assignments_lesson_unique
  `.execute(database);
  await sql`
    create unique index if not exists quiz_assignments_lesson_live_unique
      on quiz_assignments (lesson_id) where deleted_at is null
  `.execute(database);
}

/**
 * Fails if one lesson now has several links (a removed one plus a live one):
 * restoring the plain unique constraint cannot succeed then. Nothing is
 * deleted to make it pass; clean those rows by hand first.
 */
export async function down(database: Kysely<unknown>): Promise<void> {
  // A removed link would come back to life as a live one: refuse instead.
  const removed = await sql<{ n: string }>`
    select count(*)::text as n from quiz_assignments where deleted_at is not null
  `.execute(database);
  if (Number(removed.rows[0]?.n ?? 0) > 0)
    throw new Error(
      "Removed quiz links exist: purge them by hand before rolling back.",
    );
  await sql`drop index if exists quiz_assignments_lesson_live_unique`.execute(
    database,
  );
  await sql`
    alter table quiz_assignments
      add constraint quiz_assignments_lesson_unique unique (lesson_id)
  `.execute(database);
  await sql`
    alter table quiz_assignments drop column if exists deleted_at
  `.execute(database);
}
