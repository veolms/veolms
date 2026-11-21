import { sql, type Kysely } from "kysely";

/**
 * Website builder, phase 2 (Website Builder PRD, PGM-06).
 *
 * A deleted page is kept for 30 days and can be restored. `deleted_at`
 * marks it; while deleted it is off the site and its address is free for
 * another page, so the unique address rule covers only pages not deleted.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table site_pages
      add column if not exists deleted_at timestamptz
  `.execute(database);
  await sql`
    alter table site_pages drop constraint if exists site_pages_slug_key
  `.execute(database);
  await sql`
    create unique index if not exists site_pages_slug_key
      on site_pages (slug) where deleted_at is null
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`delete from site_pages where deleted_at is not null`.execute(
    database,
  );
  await sql`drop index if exists site_pages_slug_key`.execute(database);
  await sql`
    alter table site_pages
      add constraint site_pages_slug_key unique (slug)
  `.execute(database);
  await sql`alter table site_pages drop column if exists deleted_at`.execute(
    database,
  );
}
