import { sql, type Kysely } from "kysely";

/**
 * Immutable, per-owner theme settings snapshots. Each explicit Apply of a
 * palette the owner's history does not have yet appends one row here; going
 * back to an earlier palette does not repeat it. Editing, previewing, saving
 * and palette synchronization never add one.
 *
 * Baseline rows are backfilled from `user_settings` as sequence 1 so the
 * configuration that existed before this feature keeps its history.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    create table if not exists user_settings_revisions (
      id uuid primary key default gen_random_uuid(),
      owner_id uuid not null references users (id) on delete cascade,
      sequence integer not null,
      settings jsonb not null,
      settings_version integer not null,
      created_at timestamptz not null default current_timestamp,
      constraint user_settings_revisions_sequence_positive
        check (sequence >= 1),
      constraint user_settings_revisions_settings_version_positive
        check (settings_version >= 1),
      constraint user_settings_revisions_document_object
        check (jsonb_typeof(settings) = 'object'),
      constraint user_settings_revisions_document_not_empty
        check (settings <> '{}'::jsonb),
      constraint user_settings_revisions_document_size
        check (pg_column_size(settings) <= 196608),
      constraint user_settings_revisions_owner_sequence_unique
        unique (owner_id, sequence)
    )
  `.execute(database);

  await sql`
    create index if not exists user_settings_revisions_owner_sequence_idx
      on user_settings_revisions (owner_id, sequence desc)
  `.execute(database);

  await sql`
    create index if not exists user_settings_revisions_owner_created_idx
      on user_settings_revisions (owner_id, created_at desc)
  `.execute(database);

  await sql`
    insert into user_settings_revisions (
      owner_id,
      sequence,
      settings,
      settings_version,
      created_at
    )
    select
      owner_id,
      1,
      settings,
      settings_version,
      created_at
    from user_settings
    on conflict (owner_id, sequence) do nothing
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`
    do $$
    declare
      stamp text := to_char(clock_timestamp(), 'YYYYMMDD_HH24MISS_US');
      archive_name text := format(
        'user_settings_revisions_rollback_%s',
        stamp
      );
    begin
      if to_regclass('user_settings_revisions') is not null then
        execute format('alter table user_settings_revisions rename to %I', archive_name);
        execute format(
          'alter table %I rename constraint user_settings_revisions_pkey to %I',
          archive_name,
          format('user_settings_revisions_%s_pkey', stamp)
        );
        execute format(
          'alter table %I rename constraint user_settings_revisions_owner_sequence_unique to %I',
          archive_name,
          format('user_settings_revisions_%s_seq_unique', stamp)
        );
        execute format(
          'alter index if exists user_settings_revisions_owner_sequence_idx rename to %I',
          format('user_settings_revisions_%s_seq_idx', stamp)
        );
        execute format(
          'alter index if exists user_settings_revisions_owner_created_idx rename to %I',
          format('user_settings_revisions_%s_created_idx', stamp)
        );
      end if;
    end
    $$
  `.execute(database);
}
