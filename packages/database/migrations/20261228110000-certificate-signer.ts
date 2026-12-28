import { sql, type Kysely } from "kysely";

/** The signer's name and title printed under the signature; null for none. */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table certificate_academy_settings
      add column if not exists signer_name text,
      add column if not exists signer_title text
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table certificate_academy_settings
      drop column if exists signer_name,
      drop column if exists signer_title
  `.execute(database);
}
