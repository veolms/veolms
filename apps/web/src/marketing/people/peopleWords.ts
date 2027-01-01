import type {
  MarketingLeftOutReason,
  MarketingList,
  MarketingRowNote,
} from "@veolms/contracts";

import { formatCount, type MarketingChannel } from "../marketingHelpers";

export const LEFT_OUT_WORDS: Record<MarketingLeftOutReason, string> = {
  no_address: "No email address",
  not_confirmed: "Email not confirmed",
  bounced: "Email bounced",
  unsubscribed: "Unsubscribed",
  no_verified_number: "No verified number",
  not_agreed: "Hasn’t agreed to WhatsApp offers",
  stopped: "Stopped WhatsApp offers",
  us_number: "US number (Meta doesn’t deliver offers there)",
};

export const ROW_NOTE_WORDS: Record<MarketingRowNote, string> = {
  no_contact: "No email or phone",
  duplicate: "Repeated",
  bad_email: "Email isn’t valid",
  bad_phone: "Phone isn’t valid",
  student: "Already a student",
  unsubscribed: "Unsubscribed from emails",
  bounced: "Email bounced before",
  stopped: "Stopped WhatsApp offers",
};

export const peopleCount = (count: number) =>
  `${formatCount(count)} ${count === 1 ? "person" : "people"}`;

/** "240 people · 200 with email": what this channel can use of a list. */
export const listSummary = (list: MarketingList, channel: MarketingChannel) =>
  `${peopleCount(list.people)} · ${
    channel === "email"
      ? `${formatCount(list.withEmail)} with email`
      : `${formatCount(list.withPhone)} with phone`
  }`;
