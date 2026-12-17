import { sql, type Kysely } from "kysely";

/**
 * Learners' custom themes (Phase 1: storage and the private API).
 *
 * One row per theme, owned by the learner who made it. `document` follows
 * `themeDocumentSchema` from `@veolms/contracts`; `name` and `schema_version`
 * mirror fields inside it so the owner's list and the uniqueness rule do not
 * need to open the JSON.
 *
 * Rules the database owns:
 * - a theme belongs to exactly one user, and goes when that user goes;
 * - a user cannot have two themes whose names differ only by case;
 * - visibility starts private (the Phase 1 API never changes it);
 * - `revision` starts at 1 and the API increments it on every save, so an
 *   older copy cannot overwrite a newer one;
 * - the document is an object, is not empty, and has a size backstop far
 *   above the API's own 64 KiB limit.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    create table if not exists user_themes (
      id uuid primary key default gen_random_uuid(),
      owner_id uuid not null references users (id) on delete cascade,
      name text not null,
      document jsonb not null,
      schema_version integer not null,
      visibility text not null default 'private',
      revision integer not null default 1,
      created_at timestamptz not null default current_timestamp,
      updated_at timestamptz not null default current_timestamp,
      constraint user_themes_name_length
        check (char_length(name) between 1 and 80),
      constraint user_themes_schema_version_valid
        check (schema_version >= 1),
      constraint user_themes_visibility_valid
        check (visibility in ('private', 'public')),
      constraint user_themes_revision_valid
        check (revision >= 1),
      constraint user_themes_document_object
        check (jsonb_typeof(document) = 'object'),
      constraint user_themes_document_not_empty
        check (document <> '{}'::jsonb),
      constraint user_themes_document_size
        check (pg_column_size(document) <= 131072)
    )
  `.execute(database);

  // One name per owner, compared without case. This is the rule the service
  // reports as THEME_NAME_TAKEN when two saves race.
  await sql`
    create unique index if not exists user_themes_owner_name_unique
      on user_themes (owner_id, lower(name))
  `.execute(database);

  // The owner's list, newest save first.
  await sql`
    create index if not exists user_themes_owner_updated_idx
      on user_themes (owner_id, updated_at desc, id)
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`drop table if exists user_themes`.execute(database);
}
