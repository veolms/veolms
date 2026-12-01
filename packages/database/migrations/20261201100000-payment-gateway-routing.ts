import { sql, type Kysely } from "kysely";

/**
 * Gateways an academy connects itself (Platform → Payments), and which
 * gateway takes the payments of each region.
 *
 * `creator_payment_configs` keeps earlier credentials when they are replaced
 * or disconnected: payments made with them are still asked about and
 * refunded with them. `account_ref` is what ties a payment's ids to its
 * credentials, `mode` says whether they are test or live ones, and a retired
 * row has `retired_at`. One person may therefore have several rows for a
 * gateway, of which one is in use.
 *
 * `payment_gateway_routing` holds the academy's choice per region; a region
 * with no row uses the server's own rule, as before this table.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table creator_payment_configs
      add column if not exists mode text,
      add column if not exists account_ref text,
      add column if not exists retired_at timestamptz,
      drop constraint if exists creator_payment_configs_creator_provider_unique,
      drop constraint if exists creator_payment_configs_mode_valid,
      add constraint creator_payment_configs_mode_valid
        check (mode is null or mode in ('test', 'live'))
  `.execute(database);
  await sql`
    create unique index if not exists creator_payment_configs_creator_provider_active
      on creator_payment_configs (creator_id, provider)
      where is_active
  `.execute(database);

  await sql`
    create table if not exists payment_gateway_routing (
      region text primary key,
      provider text not null,
      updated_by uuid references users (id) on delete set null,
      updated_at timestamptz not null default current_timestamp,
      constraint payment_gateway_routing_region_valid
        check (region in ('domestic', 'international'))
    )
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`drop table if exists payment_gateway_routing`.execute(database);
  await sql`drop index if exists creator_payment_configs_creator_provider_active`.execute(
    database,
  );
  // Only the credentials in use fit the older rule of one row per person
  // and gateway.
  await sql`delete from creator_payment_configs where not is_active`.execute(
    database,
  );
  await sql`
    alter table creator_payment_configs
      drop constraint if exists creator_payment_configs_mode_valid,
      drop column if exists mode,
      drop column if exists account_ref,
      drop column if exists retired_at,
      add constraint creator_payment_configs_creator_provider_unique
        unique (creator_id, provider)
  `.execute(database);
}
