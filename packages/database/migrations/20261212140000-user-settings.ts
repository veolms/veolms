import { sql, type Kysely } from "kysely";

/**
 * Learners' settings.json (Phase 2: one file per account).
 *
 * `settings` follows `settingsDocumentSchema` from `@veolms/contracts`: the
 * versioned envelope whose `methods.theme` holds the custom theme document.
 * A learner has at most one row, so the owner is the primary key.
 *
 * The migration copies the most recently saved custom theme from the Phase 1
 * `user_themes` table into the new envelope. That table is kept so a rollback
 * can still read the original rows; the API no longer writes to it.
 *
 * Rollback never silently discards saved settings: `down` renames the table
 * to `user_settings_rollback_<UTC timestamp>` instead of dropping it. To
 * restore those rows after rolling forward, copy them back into
 * `user_settings` (or rename the archive back while the table is absent).
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    create table if not exists user_settings (
      owner_id uuid primary key references users (id) on delete cascade,
      settings jsonb not null,
      settings_version integer not null,
      revision integer not null default 1,
      created_at timestamptz not null default current_timestamp,
      updated_at timestamptz not null default current_timestamp,
      constraint user_settings_version_valid
        check (settings_version >= 1),
      constraint user_settings_revision_valid
        check (revision >= 1),
      constraint user_settings_document_object
        check (jsonb_typeof(settings) = 'object'),
      constraint user_settings_document_not_empty
        check (settings <> '{}'::jsonb),
      constraint user_settings_document_size
        check (pg_column_size(settings) <= 196608)
    )
  `.execute(database);

  // One theme per learner before this migration; the newest one becomes the
  // theme method of their settings.json.
  await sql`
    insert into user_settings (
      owner_id,
      settings,
      settings_version,
      revision,
      created_at,
      updated_at
    )
    select distinct on (owner_id)
      owner_id,
      jsonb_build_object(
        '$schema', 'https://veolms.com/schemas/settings/v1.json',
        'settingsVersion', 1,
        'methods', jsonb_build_object('theme', document)
      ),
      1,
      1,
      created_at,
      updated_at
    from user_themes
    order by owner_id, updated_at desc, id
    on conflict (owner_id) do nothing
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  // Preserve every saved settings.json document on rollback under a unique
  // archive name; dropping the live table is only safe because its rows stay
  // intact in the archive and can be restored by an operator.
  await sql`
    do $$
    declare
      archive_name text := format(
        'user_settings_rollback_%s',
        to_char(clock_timestamp(), 'YYYYMMDD_HH24MISS_US')
      );
    begin
      if to_regclass('user_settings') is not null then
        execute format('alter table user_settings rename to %I', archive_name);
      end if;
    end
    $$
  `.execute(database);
}
