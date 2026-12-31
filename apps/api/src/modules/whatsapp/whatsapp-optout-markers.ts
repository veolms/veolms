import type { DatabaseExecutor } from "@veolms/database";
import { sql, type RawBuilder } from "kysely";

import { optoutMarker } from "../marketing/marketing-optout-markers.ts";

/**
 * The stop of people whose account was deleted. Their number is gone, so what
 * is kept is a keyed hash of it. Only the person's own yes takes it away, so
 * while it is there the answer is no, whatever an academy's list says.
 */
export const phoneMarkerOf = optoutMarker("whatsapp-optout-marker");

/** Said stop, and not yes again since. `k` is `whatsapp_contacts`. */
const SAID_STOP = sql<boolean>`coalesce(k.marketing_opted_out_at is not null
  and (k.marketing_opted_in_at is null
    or k.marketing_opted_out_at >= k.marketing_opted_in_at), false)`;

/** What `STOPPED` reads: a number's contact `k` and its marker `w`, if any. */
export const stopFacts = (phoneNo: RawBuilder<unknown>) => sql`
  left join whatsapp_contacts k on k.phone_no = ${phoneNo}
  left join whatsapp_optout_markers w on w.phone_hash = ${phoneMarkerOf(phoneNo)}`;

/** Wants no offers. */
export const STOPPED = sql<boolean>`(${SAID_STOP} or w.phone_hash is not null)`;

/** Before a chat is erased: keeps the stop, if that is their last word. */
export async function keepWhatsAppStop(
  trx: DatabaseExecutor,
  phoneNo: string,
): Promise<void> {
  await sql`
    insert into whatsapp_optout_markers (phone_hash)
    select ${phoneMarkerOf(sql`k.phone_no`)} from whatsapp_contacts k
    where k.phone_no = ${phoneNo} and ${SAID_STOP}
    for update of k
    on conflict do nothing
  `.execute(trx);
}

/** They said yes themselves. After their contact is written, never before. */
export async function forgetWhatsAppStops(
  database: DatabaseExecutor,
  phones: readonly string[],
): Promise<void> {
  if (!phones.length) return;
  await sql`
    delete from whatsapp_optout_markers
    where phone_hash in (
      select ${phoneMarkerOf(sql`e.phone_no`)}
      from unnest(${sql.val(phones)}::text[]) as e(phone_no))
  `.execute(database);
}
