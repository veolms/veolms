import {
  MARKETING_RECIPIENT_FILTERS,
  type MarketingRecipient,
  type MarketingRecipientFilter,
} from "@veolms/contracts";
import { useState } from "react";

import { useMarketingRecipients } from "../services/marketing";
import { SentPeople, type SentPerson } from "./campaign/SentPeople";
import type { ChipTone } from "./marketingUi";

const FILTER_WORDS: Record<MarketingRecipientFilter, string> = {
  all: "Everyone",
  delivered: "Delivered",
  opened: "Opened",
  clicked: "Clicked",
  not_opened: "Didn’t open",
  bounced: "Bounced",
  complained: "Marked as spam",
  unsubscribed: "Unsubscribed",
  failed: "Failed",
  skipped: "Skipped",
};
/** What only the mail provider can tell us. */
const FROM_PROVIDER: readonly MarketingRecipientFilter[] = [
  "delivered",
  "bounced",
  "complained",
];

function statusOf(
  person: MarketingRecipient,
): readonly [word: string, tone: ChipTone] {
  if (person.complainedAt) return ["Marked as spam", "red"];
  if (person.openedAt) return ["Opened", "green"];
  if (person.clickedAt || person.deliveredAt) return ["Delivered", "green"];
  if (person.bouncedAt) return ["Bounced", "red"];
  switch (person.status) {
    case "pending":
      return ["Waiting", "plain"];
    case "sent":
      return ["Sent", "accent"];
    case "failed":
      return ["Failed", "red"];
    case "skipped":
      return ["Not sent", "amber"];
  }
}

const personOf = (person: MarketingRecipient): SentPerson => ({
  id: person.id,
  name: person.name,
  contact: person.email,
  status: statusOf(person),
  at:
    person.complainedAt ??
    person.openedAt ??
    person.deliveredAt ??
    person.bouncedAt ??
    person.sentAt,
  did: [
    ...(person.clickedAt ? ["Clicked"] : []),
    ...(person.unsubscribedAt ? ["Unsubscribed"] : []),
  ],
  // One waiting to be tried again keeps what went wrong to itself.
  reason: person.status === "pending" ? null : person.error,
});

/** Everyone an email went to, and what each one did. */
export function EmailRecipients({
  id,
  refreshMs,
  tracksDelivery,
}: {
  id: string;
  refreshMs: number | false;
  tracksDelivery: boolean;
}) {
  const [filter, setFilter] = useState<MarketingRecipientFilter>("all");
  const [search, setSearch] = useState("");
  const list = useMarketingRecipients(id, filter, search, { refreshMs });
  return (
    <SentPeople
      people={
        list.data?.pages.flatMap((page) => page.recipients.map(personOf)) ?? []
      }
      query={list}
      filters={MARKETING_RECIPIENT_FILTERS.filter(
        (option) => tracksDelivery || !FROM_PROVIDER.includes(option),
      ).map((option) => ({ id: option, label: FILTER_WORDS[option] }))}
      filter={filter}
      onFilter={setFilter}
      search={search}
      onSearch={setSearch}
    />
  );
}
