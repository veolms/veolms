import { sql, type Kysely } from "kysely";

/**
 * When the stop behind a marker was said, so that an older yes which arrives
 * late (Meta sends again what it could not deliver) does not undo it.
 *
 * Only a new, empty column: nothing waits for it. Markers from before have
 * none, and any yes removes them, as it did.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table whatsapp_optout_markers
      add column if not exists stopped_at timestamptz
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table whatsapp_optout_markers drop column if exists stopped_at
  `.execute(database);
}
