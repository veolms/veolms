import { sql, type Kysely } from "kysely";

/**
 * An academy that is already set up keeps looking as it did: `legacy_brand`
 * for its pages, and on its certificates the signature and badge the built-in certificate used to print for
 * everyone. An academy that is already set up keeps them where it uploaded
 * none, so its certificates do not change: true prints it, false is turned
 * off, null (every new academy, whose setup comes after the migrations) has
 * none.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table academy add column if not exists legacy_brand boolean
  `.execute(database);
  await sql`
    update academy set legacy_brand = true where setup_completed
  `.execute(database);
  await sql`
    alter table certificate_academy_settings
      add column if not exists legacy_signature boolean,
      add column if not exists legacy_badge boolean
  `.execute(database);
  await sql`
    insert into certificate_academy_settings (id, legacy_signature, legacy_badge)
    select true, true, true
    where exists (select 1 from academy where setup_completed)
    on conflict (id) do update
      set legacy_signature = true, legacy_badge = true
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`alter table academy drop column if exists legacy_brand`.execute(
    database,
  );
  await sql`
    alter table certificate_academy_settings
      drop column if exists legacy_signature,
      drop column if exists legacy_badge
  `.execute(database);
}
