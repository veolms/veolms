import { sql, type Kysely } from "kysely";

/**
 * Object storage settings configured through the self-host /setup UI
 * (secret access key is stored encrypted with AES-256-GCM).
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await database.schema
    .createTable("self_host_storage_settings")
    .addColumn("id", "boolean", (column) => column.primaryKey().defaultTo(true))
    .addColumn("provider", "varchar(32)", (column) => column.notNull())
    .addColumn("endpoint", "varchar(512)")
    .addColumn("region", "varchar(64)", (column) => column.notNull())
    .addColumn("bucket", "varchar(128)", (column) => column.notNull())
    .addColumn("access_key_id", "varchar(255)", (column) => column.notNull())
    .addColumn("secret_access_key_encrypted", "text", (column) =>
      column.notNull(),
    )
    .addColumn("force_path_style", "boolean", (column) =>
      column.notNull().defaultTo(false),
    )
    .addColumn("mediaconvert_endpoint", "varchar(512)")
    .addColumn("updated_at", "timestamptz", (column) =>
      column.notNull().defaultTo(sql`now()`),
    )
    .execute();

  await database.schema
    .alterTable("self_host_storage_settings")
    .addCheckConstraint(
      "self_host_storage_settings_singleton_check",
      sql`id is true`,
    )
    .execute();
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await database.schema.dropTable("self_host_storage_settings").execute();
}
