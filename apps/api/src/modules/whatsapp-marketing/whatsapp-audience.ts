/**
 * Who a WhatsApp campaign can be sent to: a verified number that agreed to
 * offers, has not stopped them since and is not a US number. The audience
 * itself is the same as for email.
 */
import type { DatabaseExecutor } from "@veolms/database";
import { sql } from "kysely";

import type { MarketingChannel } from "../marketing/marketing-channel.ts";
import { stoppedOffers } from "../whatsapp/whatsapp-optout-markers.ts";
import { NON_US_AREA_CODES } from "./us-numbers.ts";

/** Whether this number stopped offers, with or without an account. */
export async function hasStoppedOffers(
  database: DatabaseExecutor,
  phoneNo: string,
): Promise<boolean> {
  const found = await sql<{ stopped: boolean }>`
    select ${stoppedOffers(sql`e.phone_no`)} as stopped
    from (select ${phoneNo}::text as phone_no) e
    left join whatsapp_contacts k on k.phone_no = e.phone_no
  `.execute(database);
  return found.rows[0]!.stopped;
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
    when ${stoppedOffers(sql`c.contact`)} then 'stopped'
    when k.marketing_opted_in_at is null then 'not_agreed'
    when c.contact ~ '^\\+1[0-9]{10}$'
      and not (substr(c.contact, 3, 3) = any(${sql.val(NON_US_AREA_CODES)}::text[])) then 'us_number'
  end`,
};
