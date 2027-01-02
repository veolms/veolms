import crypto from "node:crypto";

import type { DatabaseExecutor } from "@veolms/database";
import { sql, type RawBuilder } from "kysely";

import { config } from "../../config.ts";

/**
 * The "no" to marketing email of people whose account was deleted. Their
 * address is gone, so what is kept is a keyed hash of it, compared where the
 * other "no"s are read. It counts like an unsubscribe without an account: it
 * stops marketing only, and what someone chooses in their account wins.
 */

/**
 * HMAC-SHA256 of an address or number as Postgres works it out, so that a
 * list of any length is compared in the query that reads it. Each kind has a
 * key of its own by its `label`, which must never change: the server's secret
 * does not reach the database, and one kind can't be compared with another.
 */
export function optoutMarker(label: string) {
  const key = crypto
    .createHmac("sha256", config.SESSION_SECRET)
    .update(label)
    .digest();
  const pad = (byte: number) =>
    Buffer.alloc(64, byte).map((value, index) => value ^ (key[index] ?? 0));
  const inner = Buffer.from(pad(0x36));
  const outer = Buffer.from(pad(0x5c));
  return (contact: RawBuilder<unknown>): RawBuilder<string> =>
    sql<string>`encode(sha256(${outer}::bytea || sha256(${inner}::bytea
      || convert_to(lower(btrim(${contact})), 'UTF8'))), 'hex')`;
}

export const markerOf = optoutMarker("marketing-optout-marker");

/**
 * Before a person is erased: keeps their "no", if that is their last word.
 * A complaint about an email is one; an address that bounced is not.
 */
export async function keepMarketingNo(
  trx: DatabaseExecutor,
  person: { id: string; email: string },
): Promise<void> {
  const email = sql`${person.email}::text`;
  const chosen = sql`(select p.enabled from notification_preferences p
    where p.user_id = ${person.id} and p.notification_type = 'marketing.email'
      and p.channel = 'email')`;
  const complained = sql`exists (select 1 from email_suppressions s
    where lower(s.email) = lower(${email}) and s.reason = 'complaint')`;
  // They said yes since an earlier account of theirs was deleted.
  await sql`
    delete from marketing_optout_markers
    where email_hash = ${markerOf(email)} and ${chosen} and not ${complained}
  `.execute(trx);
  await sql`
    insert into marketing_optout_markers (email_hash)
    select ${markerOf(email)}
    where ${complained} or not coalesce(${chosen}, not exists (
      select 1 from marketing_email_optouts o
      where lower(o.email) = lower(${email})))
    on conflict do nothing
  `.execute(trx);
}
