import { sql, type Kysely } from "kysely";

/**
 * `orders.settlement_estimated`: the settlement amount is worked out at the
 * day's rate, because the gateway has not paid the sale out yet (Dodo
 * Payments holds it in dollars until then). Replaced by what the payout
 * really brought, and then false.
 *
 * `orders.settlement_checked_at`: when the gateway was last asked what the
 * sale earned, so each order is asked about now and then, not every time.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table orders
      add column if not exists settlement_estimated boolean not null default false,
      add column if not exists settlement_checked_at timestamptz
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table orders
      drop column if exists settlement_checked_at,
      drop column if exists settlement_estimated
  `.execute(database);
}
