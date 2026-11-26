import { sql, type Kysely } from "kysely";

/**
 * Erasing a whole site. A deployment that runs many sites deletes one
 * that has closed, row by row. Affiliate commissions are append-only (a
 * trigger refuses every delete), so such a site could never be erased.
 *
 * Now a delete goes through only in a transaction that says it is erasing
 * a site: `select set_config('veolms.erasing_site', 'on', true)`. Nothing
 * else changes: a delete in any other transaction is refused as before,
 * and amounts still never change.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    create or replace function affiliate_commissions_append_only()
    returns trigger language plpgsql as $$
    begin
      if tg_op = 'DELETE' then
        -- Erasing a whole site (see the migration's note) is the one delete.
        if current_setting('veolms.erasing_site', true) = 'on' then
          return old;
        end if;
        raise exception 'affiliate commissions are never deleted'
          using errcode = 'check_violation';
      end if;
      if new.id is distinct from old.id
        or new.affiliate_id is distinct from old.affiliate_id
        or new.kind is distinct from old.kind
        or new.order_id is distinct from old.order_id
        or new.order_item_id is distinct from old.order_item_id
        or new.refund_id is distinct from old.refund_id
        or new.parent_id is distinct from old.parent_id
        or new.currency is distinct from old.currency
        or new.base_amount is distinct from old.base_amount
        or new.rule_id is distinct from old.rule_id
        or new.rate_type is distinct from old.rate_type
        or new.rate_value is distinct from old.rate_value
        or new.amount is distinct from old.amount
        or new.payout_currency is distinct from old.payout_currency
        or new.available_at is distinct from old.available_at
        or new.created_by is distinct from old.created_by
        or new.created_at is distinct from old.created_at
        or (old.payout_amount is not null
            and new.payout_amount is distinct from old.payout_amount)
        or (old.paid_at is not null
            and new.paid_at is distinct from old.paid_at)
      then
        raise exception 'affiliate commission amounts never change; write an adjustment instead'
          using errcode = 'check_violation';
      end if;
      return new;
    end
    $$
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`
    create or replace function affiliate_commissions_append_only()
    returns trigger language plpgsql as $$
    begin
      if tg_op = 'DELETE' then
        raise exception 'affiliate commissions are never deleted'
          using errcode = 'check_violation';
      end if;
      if new.id is distinct from old.id
        or new.affiliate_id is distinct from old.affiliate_id
        or new.kind is distinct from old.kind
        or new.order_id is distinct from old.order_id
        or new.order_item_id is distinct from old.order_item_id
        or new.refund_id is distinct from old.refund_id
        or new.parent_id is distinct from old.parent_id
        or new.currency is distinct from old.currency
        or new.base_amount is distinct from old.base_amount
        or new.rule_id is distinct from old.rule_id
        or new.rate_type is distinct from old.rate_type
        or new.rate_value is distinct from old.rate_value
        or new.amount is distinct from old.amount
        or new.payout_currency is distinct from old.payout_currency
        or new.available_at is distinct from old.available_at
        or new.created_by is distinct from old.created_by
        or new.created_at is distinct from old.created_at
        or (old.payout_amount is not null
            and new.payout_amount is distinct from old.payout_amount)
        or (old.paid_at is not null
            and new.paid_at is distinct from old.paid_at)
      then
        raise exception 'affiliate commission amounts never change; write an adjustment instead'
          using errcode = 'check_violation';
      end if;
      return new;
    end
    $$
  `.execute(database);
}
