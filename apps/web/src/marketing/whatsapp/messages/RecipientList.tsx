import {
  WHATSAPP_RECIPIENT_FILTERS,
  type WhatsAppRecipient,
  type WhatsAppRecipientFilter,
  type WhatsAppRecipientStatus,
} from "@veolms/contracts";
import { useState } from "react";

import { FilterChips } from "../../../components/FilterChips";
import { InfiniteListEnd } from "../../../components/InfiniteListEnd";
import { CenteredLoadingSpinner } from "../../../components/LoadingSpinner";
import { cn } from "../../../lib/utils";
import { useWhatsAppRecipients } from "../../../services/whatsapp-marketing";
import { surfaceClass } from "../../../workshops/workshopHelpers";
import {
  CardHeader,
  LoadFailed,
  StatusChip,
  divideClass,
  type ChipTone,
} from "../../marketingUi";
import { formatWhen } from "../whatsappHelpers";

const STATUS: Record<WhatsAppRecipientStatus, readonly [string, ChipTone]> = {
  pending: ["Waiting", "plain"],
  sending: ["Sending", "accent"],
  sent: ["Sent", "accent"],
  delivered: ["Delivered", "green"],
  read: ["Read", "green"],
  failed: ["Failed", "red"],
  skipped: ["Not sent", "amber"],
};

const FILTERS: Record<WhatsAppRecipientFilter, string> = {
  all: "Everyone",
  delivered: "Delivered",
  read: "Read",
  clicked: "Clicked",
  replied: "Replied",
  stopped: "Stopped offers",
  unsent: "Not sent",
  waiting: "Waiting",
};

function Row({ person }: { person: WhatsAppRecipient }) {
  const [label, tone] = STATUS[person.status];
  const extra = [
    person.clickedAt ? "Clicked" : "",
    person.repliedAt ? "Replied" : "",
    person.stoppedAt ? "Stopped offers" : "",
  ].filter(Boolean);
  const at = person.readAt ?? person.deliveredAt ?? person.sentAt;
  return (
    <li className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 px-4 py-3 sm:px-7">
      <div className="min-w-0">
        <p className="m-0 text-sm font-semibold break-words text-(--text)">
          {person.name}
        </p>
        <p className="m-0 text-xs text-(--muted)">
          {person.phoneNo}
          {at ? ` · ${formatWhen(at)}` : ""}
          {extra.length ? ` · ${extra.join(" · ")}` : ""}
        </p>
        {person.reason ? (
          <p className="m-0 mt-0.5 text-xs text-rose-500">{person.reason}</p>
        ) : null}
      </div>
      <StatusChip tone={tone}>{label}</StatusChip>
    </li>
  );
}

export function RecipientList({
  id,
  refreshMs,
}: {
  id: string;
  refreshMs: number | false;
}) {
  const [filter, setFilter] = useState<WhatsAppRecipientFilter>("all");
  const list = useWhatsAppRecipients(id, { filter }, refreshMs);
  const people = list.data?.pages.flatMap((page) => page.recipients) ?? [];
  return (
    <section aria-label="People" className={cn(surfaceClass, "min-w-0")}>
      <CardHeader title="People" />
      <FilterChips
        ariaLabel="Show"
        className="px-4 py-3 sm:px-7"
        value={filter}
        onChange={setFilter}
        items={WHATSAPP_RECIPIENT_FILTERS.map((value) => ({
          id: value,
          label: FILTERS[value],
        }))}
      />
      {list.isPending ? (
        <CenteredLoadingSpinner
          label="Loading people"
          className="min-h-40 py-10"
        />
      ) : list.isError ? (
        <LoadFailed
          text="The people couldn’t load."
          onRetry={() => void list.refetch()}
        />
      ) : people.length === 0 ? (
        <p className="m-0 px-4 py-8 text-center text-[13px] text-(--muted)">
          Nobody here.
        </p>
      ) : (
        <>
          <ul className={`m-0 list-none p-0 ${divideClass}`}>
            {people.map((person) => (
              <Row key={person.id} person={person} />
            ))}
          </ul>
          <InfiniteListEnd
            hasNextPage={list.hasNextPage}
            isFetchingNextPage={list.isFetchingNextPage}
            fetchNextPage={list.fetchNextPage}
            label="people"
          />
        </>
      )}
    </section>
  );
}
