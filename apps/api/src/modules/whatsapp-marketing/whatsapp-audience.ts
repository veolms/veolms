/**
 * Who a WhatsApp campaign can be sent to: a verified number that agreed to
 * offers, has not stopped them since and is not a US number. The audience
 * itself is the same as for email.
 */
import type { DatabaseExecutor } from "@veolms/database";
import { sql } from "kysely";

import type { MarketingChannel } from "../marketing/marketing-channel.ts";
import { NON_US_AREA_CODES } from "./us-numbers.ts";

/** Said stop, and not yes again since. `k` is `whatsapp_contacts`. */
export const STOPPED = sql`k.marketing_opted_out_at is not null
  and (k.marketing_opted_in_at is null
    or k.marketing_opted_out_at >= k.marketing_opted_in_at)`;

/** Whether this number stopped offers, with or without an account. */
export async function hasStoppedOffers(
  database: DatabaseExecutor,
  phoneNo: string,
): Promise<boolean> {
  const found = await sql`
    select 1 from whatsapp_contacts k
    where k.phone_no = ${phoneNo} and ${STOPPED}
  `.execute(database);
  return found.rows.length > 0;
}

export const WHATSAPP: MarketingChannel = {
  recipients: "whatsapp_campaign_recipients",
  messages: "whatsapp_campaigns",
  messageId: "campaign_id",
  repliedAt: "replied_at",
  contact: "phone_no",
  facts: sql`left join whatsapp_contacts k on k.phone_no = c.contact`,
  leftOut: sql`case
    when c.contact is null
      or (u.phone_verified_at is null and p.person_id is null) then 'no_verified_number'
    when ${STOPPED} then 'stopped'
    when k.marketing_opted_in_at is null then 'not_agreed'
    when c.contact ~ '^\\+1[0-9]{10}$'
      and not (substr(c.contact, 3, 3) = any(${sql.val(NON_US_AREA_CODES)}::text[])) then 'us_number'
  end`,
};
