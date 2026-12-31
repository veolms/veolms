import { sql, type Kysely } from "kysely";

/**
 * Hiding a reply left it in its thread's reply count, so a question whose
 * only reply was hidden still said "1 reply" and counted as answered. Hiding
 * now takes it off; this corrects the threads with a reply hidden before.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    update learning_threads as t
    set replies_count = visible.count
    from (
      select
        thread_id,
        (count(*) filter (where status = 'active'))::int as count
      from learning_replies
      group by thread_id
      having bool_or(status = 'hidden')
    ) as visible
    where visible.thread_id = t.id
      and t.replies_count <> visible.count
  `.execute(database);
}

/** The corrected counts are right for the code before this too. */
export async function down(): Promise<void> {}
