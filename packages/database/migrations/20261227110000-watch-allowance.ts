import { sql, type Kysely } from "kysely";

/**
 * How much watch time a learner's next save may still count, one row per
 * learner. Without it every save was given the same time again. A learner
 * with no row starts from their last saved progress, so nothing is backfilled.
 *
 * Safe while the site runs: it only adds a table, which the version before
 * does not know. The reference to `users` needs a short lock on that table;
 * if a long transaction holds it, this gives up after 5 seconds rather than
 * keeping sign-ins waiting behind it, and can simply be run again.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(database);
  await sql`
    create table if not exists learning_watch_allowances (
      user_id uuid primary key references users (id) on delete cascade,
      counted_until timestamptz not null,
      spare_seconds numeric not null check (spare_seconds >= 0)
    )
  `.execute(database);
  await sql`set local lock_timeout to default`.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`drop table if exists learning_watch_allowances`.execute(database);
}
