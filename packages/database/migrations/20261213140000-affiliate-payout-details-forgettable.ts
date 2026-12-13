import { sql, type Kysely } from "kysely";

/**
 * Each payout keeps a copy of the affiliate's encrypted payout details (the
 * account or UPI id it was asked to be paid to). Once the payout is closed
 * and the affiliate's own details are deleted (by them, on rejection, or
 * after 24 idle months: PRD section 15.4), that copy has no use either, so
 * it may now be empty. Copies already orphaned are cleared here.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table affiliate_payouts
    alter column payout_details_encrypted drop not null
  `.execute(database);
  await sql`
    update affiliate_payouts p set payout_details_encrypted = null
    where p.payout_details_encrypted is not null
      and p.status <> 'requested'
      and exists (select 1 from affiliates a
        where a.id = p.affiliate_id and a.payout_details_encrypted is null)
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  // A forgotten copy cannot come back; an empty one keeps a placeholder so
  // the column can be required again.
  await sql`
    update affiliate_payouts set payout_details_encrypted = 'forgotten'
    where payout_details_encrypted is null
  `.execute(database);
  await sql`
    alter table affiliate_payouts
    alter column payout_details_encrypted set not null
  `.execute(database);
}
