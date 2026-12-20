import { sql, type Kysely } from "kysely";

/**
 * Compatibility migration for installations that already recorded the
 * quiet-hours migrations before push originals recorded the digest that
 * consolidated them. New installations get this column from the original
 * quiet-hours migration; `if not exists` makes this a no-op there.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table push_deliveries
      add column if not exists replaced_by_digest_id uuid
        references notification_digests (id) on delete set null
  `.execute(database);
}

export async function down(_database: Kysely<unknown>): Promise<void> {
  // The original quiet-hours migration owns the column and removes it on its
  // own rollback; this compatibility migration must leave it in place so
  // that rollback can still resolve push originals.
}
