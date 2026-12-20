import { sql, type Kysely } from "kysely";

/**
 * The delivery-target and push-source checks are added NOT VALID by the
 * quiet-hours migration, so new writes are already enforced. Validating
 * existing rows scans the whole table: `VALIDATE CONSTRAINT` takes SHARE
 * UPDATE EXCLUSIVE (no read/write stall on its own), but the Kysely migrator
 * runs every pending migration in ONE transaction, so validating here would
 * keep the `ADD CONSTRAINT` lock held through the scan and stall live queue
 * writes. Separate migration files do not create a commit boundary.
 *
 * The scan therefore runs from `migrate.ts` AFTER `migrateToLatest()` commits
 * (see `validateNotificationQuietHoursChecks`), so live reads and writes are
 * never blocked behind it. Until then the constraints stay enforced for new
 * rows.
 */
export async function up(_database: Kysely<unknown>): Promise<void> {
  // Intentionally empty: validation runs after the migration transaction
  // commits, from the migrate script.
}

export async function down(_database: Kysely<unknown>): Promise<void> {
  // Validation is not reversed; the constraints stay validated.
}

/** Validates the quiet-hours checks outside the migration transaction. */
export async function validateNotificationQuietHoursChecks<DB>(
  database: Kysely<DB>,
): Promise<void> {
  const pending = await sql<{ name: string }>`
    select c.conname as name
    from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    where c.contype = 'c'
      and not c.convalidated
      and (
        (t.relname = 'notification_deliveries'
          and c.conname = 'notification_deliveries_target_valid')
        or (t.relname = 'push_deliveries'
          and c.conname = 'push_deliveries_source_valid')
      )
  `.execute(database);
  for (const row of pending.rows) {
    if (row.name === "notification_deliveries_target_valid") {
      await sql`
        alter table notification_deliveries
          validate constraint notification_deliveries_target_valid
      `.execute(database);
    } else if (row.name === "push_deliveries_source_valid") {
      await sql`
        alter table push_deliveries
          validate constraint push_deliveries_source_valid
      `.execute(database);
    }
  }
}
