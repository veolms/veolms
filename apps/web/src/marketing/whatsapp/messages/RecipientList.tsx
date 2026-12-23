import {
  WHATSAPP_RECIPIENT_FILTERS,
  type WhatsAppRecipient,
  type WhatsAppRecipientFilter,
  type WhatsAppRecipientStatus,
} from "@veolms/contracts";
import { useState } from "react";

import { useWhatsAppRecipients } from "../../../services/whatsapp-marketing";
import { SentPeople, type SentPerson } from "../../campaign/SentPeople";
import type { ChipTone } from "../../marketingUi";

const STATUS: Record<WhatsAppRecipientStatus, readonly [string, ChipTone]> = {
  pending: ["Waiting", "plain"],
  sending: ["Sending", "accent"],
  sent: ["Sent", "accent"],
  delivered: ["Delivered", "green"],
  read: ["Read", "green"],
  failed: ["Failed", "red"],
  skipped: ["Not sent", "amber"],
};

const FILTER_WORDS: Record<WhatsAppRecipientFilter, string> = {
  all: "Everyone",
  delivered: "Delivered",
  read: "Read",
  clicked: "Clicked",
  replied: "Replied",
  stopped: "Stopped offers",
  unsent: "Not sent",
  waiting: "Waiting",
};
const FILTERS = WHATSAPP_RECIPIENT_FILTERS.map((id) => ({
  id,
  label: FILTER_WORDS[id],
}));

const personOf = (person: WhatsAppRecipient): SentPerson => ({
  id: person.id,
  name: person.name,
  contact: person.phoneNo,
  status: STATUS[person.status],
  at: person.readAt ?? person.deliveredAt ?? person.sentAt,
  did: [
    ...(person.clickedAt ? ["Clicked"] : []),
    ...(person.repliedAt ? ["Replied"] : []),
    ...(person.stoppedAt ? ["Stopped offers"] : []),
  ],
  reason: person.reason,
});

export function RecipientList({
  id,
  refreshMs,
}: {
  id: string;
  refreshMs: number | false;
}) {
  const [filter, setFilter] = useState<WhatsAppRecipientFilter>("all");
  const [search, setSearch] = useState("");
  const list = useWhatsAppRecipients(
    id,
    { filter, search: search || undefined },
    refreshMs,
  );
  return (
    <SentPeople
      people={
        list.data?.pages.flatMap((page) => page.recipients.map(personOf)) ?? []
      }
      query={list}
      filters={FILTERS}
      filter={filter}
      onFilter={setFilter}
      search={search}
      onSearch={setSearch}
    />
  );
}
