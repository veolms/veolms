import { sql, type Kysely } from "kysely";

/**
 * A deleted course's Veo Media videos are removed there after the purge
 * commits (21 Dec 2026), retried like its storage objects: storage_key holds
 * the Veo Media video id.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table course_deletion_storage_items
      drop constraint if exists course_deletion_storage_items_mode_valid,
      add constraint course_deletion_storage_items_mode_valid
        check (delete_mode in ('object', 'prefix', 'veo-media'))
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  // Those rows hold the only ids of videos still to delete at Veo Media.
  const pending = await sql<{ n: string }>`
    select count(*)::text as n from course_deletion_storage_items
    where delete_mode = 'veo-media'
  `.execute(database);
  if (Number(pending.rows[0]?.n ?? 0) > 0)
    throw new Error(
      "Rolling back is blocked while Veo Media videos are still to be " +
        "deleted: removing those rows would leave the videos there for good.",
    );
  await sql`
    alter table course_deletion_storage_items
      drop constraint if exists course_deletion_storage_items_mode_valid,
      add constraint course_deletion_storage_items_mode_valid
        check (delete_mode in ('object', 'prefix'))
  `.execute(database);
}
