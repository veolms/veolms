import { sql, type Kysely } from "kysely";

/**
 * A "shown here" link runs its page in a sandbox with no storage of its own,
 * so the page's settings (theme, panel sizes) are lost on every reload.
 * `keep_storage` lets an admin give one trusted page its real storage
 * (17 Dec 2026). Off by default: the sandbox stays for every existing link.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table short_links
      add column if not exists keep_storage boolean not null default false
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table short_links drop column if exists keep_storage
  `.execute(database);
}
