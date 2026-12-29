import { sql, type Kysely } from "kysely";

/**
 * "Copy short link" on staff pages (docs/short-links.md): `/s/<code>` leads to
 * an address of the site. Apart from `short_links`, which staff manage in
 * Marketing and which these must not fill.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    create table if not exists page_links (
      code text primary key,
      path text not null unique,
      created_by uuid references users (id) on delete set null,
      created_at timestamptz not null default current_timestamp
    )
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`drop table if exists page_links`.execute(database);
}
