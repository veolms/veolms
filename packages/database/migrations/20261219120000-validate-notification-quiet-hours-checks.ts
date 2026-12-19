import { sql, type Kysely } from "kysely";

/**
 * Validates the delivery-target and push-source checks added (NOT VALID) by
 * the quiet-hours migration. VALIDATE takes SHARE UPDATE EXCLUSIVE, which
 * does not block reads or writes, so the table scan cannot stall live claims.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table notification_deliveries
      validate constraint notification_deliveries_target_valid
  `.execute(database);
  await sql`
    alter table push_deliveries
      validate constraint push_deliveries_source_valid
  `.execute(database);
}

export async function down(_database: Kysely<unknown>): Promise<void> {
  // Validation is not reversed; the constraints stay validated.
}
