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
    insert into whatsapp_optout_markers (phone_hash, stopped_at)
    select ${phoneMarkerOf(sql`k.phone_no`)}, k.marketing_opted_out_at
    from whatsapp_contacts k
    where k.phone_no = ${phoneNo} and ${SAID_STOP}
    for update of k
    on conflict (phone_hash) do update set stopped_at =
      greatest(whatsapp_optout_markers.stopped_at, excluded.stopped_at)
  `.execute(trx);
}

/**
 * They said yes themselves. After their contact is written, never before.
 * A yes from before the stop changes nothing: Meta may deliver one late.
 */
export async function forgetWhatsAppStops(
  database: DatabaseExecutor,
  said: readonly { phoneNo: string; at: Date }[],
): Promise<void> {
  if (!said.length) return;
  await sql`
    delete from whatsapp_optout_markers w
    using unnest(
      ${sql.val(said.map((one) => one.phoneNo))}::text[],
      ${sql.val(said.map((one) => one.at))}::timestamptz[]
    ) as e(phone_no, at)
    where w.phone_hash = ${phoneMarkerOf(sql`e.phone_no`)}
      -- Meta gives whole seconds.
      and (w.stopped_at is null or date_trunc('second', w.stopped_at) <= e.at)
  `.execute(database);
}
