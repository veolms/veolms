import { sql, type Kysely } from "kysely";

export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table user_settings_revisions
      add column if not exists display_name text
  `.execute(database);

  await sql`
    alter table user_settings_revisions
      add constraint user_settings_revisions_display_name_length
      check (display_name is null or char_length(display_name) <= 80)
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table user_settings_revisions
      drop constraint if exists user_settings_revisions_display_name_length
  `.execute(database);
  // Keep the nullable display_name column so saved names survive a rollback
  // and the earlier migration's archive step retains them.
}
