import { sql, type Kysely } from "kysely";

/**
 * Indexes the affiliate tables and the daily usage figures lacked.
 *
 * Foreign keys: deleting a user, an order item or a refund checks every
 * table that refers to it, and without an index on the referring column
 * each check reads that whole table. The partial unique indexes on
 * `order_item_id` and `refund_id` cover only some rows, so the check can't
 * use them. `parent_id` also serves the "has a reversal" lookup of the
 * latest sales.
 *
 * Time ranges: the commission pass finds credited orders without a sale by
 * when they were credited, and the daily usage figures sum a day's paid
 * orders and sent marketing emails.
 *
 * Plain `create index`, not `concurrently`: the migrator runs each
 * migration in a transaction, where Postgres refuses `concurrently`.
 */
const INDEXES: readonly { name: string; definition: string }[] = [
  {
    name: "affiliate_clicks_user_idx",
    definition: "on affiliate_clicks (user_id) where user_id is not null",
  },
  {
    name: "affiliate_commissions_item_idx",
    definition:
      "on affiliate_commissions (order_item_id) where order_item_id is not null",
  },
  {
    name: "affiliate_commissions_refund_idx",
    definition:
      "on affiliate_commissions (refund_id) where refund_id is not null",
  },
  {
    name: "affiliate_commissions_parent_idx",
    definition:
      "on affiliate_commissions (parent_id) where parent_id is not null",
  },
  {
    name: "affiliate_commissions_created_by_idx",
    definition:
      "on affiliate_commissions (created_by) where created_by is not null",
  },
  {
    name: "affiliate_audit_actor_idx",
    definition:
      "on affiliate_audit_log (actor_user_id) where actor_user_id is not null",
  },
  {
    name: "affiliate_attributions_created_idx",
    definition: "on affiliate_order_attributions (created_at)",
  },
  {
    name: "orders_paid_at_paid_idx",
    definition: "on orders (paid_at) where status = 'paid'",
  },
  {
    name: "marketing_email_recipients_sent_idx",
    definition:
      "on marketing_email_recipients (sent_at) where sent_at is not null",
  },
];

export async function up(database: Kysely<unknown>): Promise<void> {
  for (const index of INDEXES) {
    await sql
      .raw(`create index if not exists ${index.name} ${index.definition}`)
      .execute(database);
  }
}

export async function down(database: Kysely<unknown>): Promise<void> {
  for (const index of [...INDEXES].reverse()) {
    await sql.raw(`drop index if exists ${index.name}`).execute(database);
  }
}
