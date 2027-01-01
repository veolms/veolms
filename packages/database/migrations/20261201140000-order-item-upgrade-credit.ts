import { sql, type Kysely } from "kysely";

/**
 * Two facts of an order line that were only known while it was priced:
 *
 * - `voluntary_amount`: what of its price the buyer chose to add (a tip), in
 *   the order's minor units. A tip is not part of what the item costs, so it
 *   brings no credit toward an upgrade. Null on lines written before this.
 * - `credited_order_item_ids`: on an upgrade from part of a course, the
 *   order lines whose price was taken off. They are looked at again when the
 *   upgrade is paid: one refunded meanwhile brings no credit. Null on any
 *   other line, and on upgrades written before this.
 *
 * Both columns are added without a default, so no row is rewritten.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table order_items
      add column if not exists voluntary_amount integer
        constraint order_items_voluntary_non_negative
          check (voluntary_amount >= 0),
      add column if not exists credited_order_item_ids uuid[]
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table order_items
      drop column if exists voluntary_amount,
      drop column if exists credited_order_item_ids
  `.execute(database);
}
