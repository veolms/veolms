import { sql, type Kysely } from "kysely";

/**
 * `academy.original_brand`: the one academy the built-in wordmark, certificate
 * signature and legal texts were made for. They used to be shown to every
 * install; now only a row marked here keeps them. New academies stay false.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`alter table academy add column if not exists original_brand boolean not null default false`.execute(
    database,
  );
  await sql`update academy set original_brand = true
    where name ilike '%procodrr%' or custom_domain ilike '%procodrr%'`.execute(
    database,
  );
  // A home page saved with the old built-in welcome.
  await sql`update home_page_settings
    set settings = jsonb_set(settings, '{hero,eyebrow}', to_jsonb(left('Welcome to ' || academy.name, 60)))
    from academy
    where not academy.original_brand
      and settings #>> '{hero,eyebrow}' = 'Welcome to ProCodrr'`.execute(
    database,
  );
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`alter table academy drop column if exists original_brand`.execute(
    database,
  );
}
