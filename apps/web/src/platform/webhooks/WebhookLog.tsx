import { CaretRightIcon as CaretRight } from "@phosphor-icons/react/CaretRight";
import {
  WEBHOOK_EVENT_LABELS,
  webhookDeliveryStatusSchema,
  type WebhookDeliverySummary,
  type WebhookEndpointSummary,
} from "@veolms/contracts";
import { useState } from "react";

import { Button } from "../../components/Button";
import {
  filterControlClasses,
  filterSelectTriggerClasses,
} from "../../components/FilterBar";
import { InfiniteListEnd } from "../../components/InfiniteListEnd";
import { LoadError } from "../../components/LoadError";
import { TimeAgo } from "../../components/TimeAgo";
import {
  ADDRESS_KEYS,
  useAddressFilters,
} from "../../components/useAddressFilters";
import { RowsSkeleton } from "../../marketing/MarketingSkeletons";
import { useWebhookDeliveries } from "../../services/webhooks";
import { ThemedSelect } from "../../ThemedSelect";
import { ResendFailedModal } from "./ResendFailedModal";
import { StatusLine } from "./StatusLine";
import { deliveryStatusOf } from "./webhookWords";

const STATUS_OPTIONS = [
  ["", "All messages"],
  ["delivered", "Delivered"],
  ["waiting", "Waiting"],
  ["failed", "Not delivered"],
] as const;

function MessageRow({
  delivery,
  onOpen,
}: {
  delivery: WebhookDeliverySummary;
  onOpen: () => void;
}) {
  const label = WEBHOOK_EVENT_LABELS[delivery.eventType].name;
  return (
    <li className="border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)] last:border-b-0">
      <button
        type="button"
        onClick={onOpen}
        className="-mx-2 flex min-h-14 w-[calc(100%+1rem)] cursor-pointer items-center gap-3 rounded-lg border-none bg-transparent px-2 py-2.5 text-left transition-colors hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-(--accent)"
      >
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="truncate text-sm font-semibold text-(--text)">
            {label}
            {delivery.reason === "test" && (
              <span className="font-normal text-(--muted)"> · Test</span>
            )}
          </span>
          <StatusLine status={deliveryStatusOf(delivery)} className="text-xs" />
        </span>
        <TimeAgo
          value={delivery.createdAt}
          className="shrink-0 text-xs text-(--muted)"
        />
        <CaretRight
          size={14}
          weight="bold"
          className="shrink-0 text-(--muted)"
          aria-hidden
        />
      </button>
    </li>
  );
}

/** What was sent to a webhook in the last 30 days, newest first. */
export function WebhookLog({
  webhook,
  onOpen,
  setNotice,
}: {
  webhook: WebhookEndpointSummary;
  onOpen: (id: string) => void;
  setNotice?: (message: string) => void;
}) {
  const [filters, setFilters] = useAddressFilters([ADDRESS_KEYS.status]);
  const status = webhookDeliveryStatusSchema.safeParse(filters.status).data;
  const [isResending, setIsResending] = useState(false);
  const query = useWebhookDeliveries(webhook.id, status);
  const deliveries = query.data?.pages.flatMap((page) => page.deliveries) ?? [];

  return (
    <section aria-labelledby="webhook-log-heading" className="grid gap-2">
      <div className="flex items-center justify-between gap-3">
        <h3
          id="webhook-log-heading"
          className="m-0 text-sm font-semibold text-(--text)"
        >
          Messages
        </h3>
        <div className={`${filterControlClasses} min-w-40`}>
          <ThemedSelect
            value={status ?? ""}
            onValueChange={(value) => setFilters({ status: value })}
            options={STATUS_OPTIONS}
            ariaLabel="Show messages"
            triggerClassName={`${filterSelectTriggerClasses} w-full`}
          />
        </div>
      </div>
      {webhook.failedCount > 0 && (
        <Button
          variant="quiet"
          className="h-10 rounded-[10px] px-4 text-sm font-semibold"
          onClick={() => setIsResending(true)}
        >
          Send all failed again ({webhook.failedCount.toLocaleString()})
        </Button>
      )}
      {!query.data ? (
        query.isError ? (
          <LoadError
            subject="the messages"
            compact
            error={query.error}
            onRetry={() => void query.refetch()}
            retrying={query.isFetching}
          />
        ) : (
          <RowsSkeleton label="Loading messages" />
        )
      ) : deliveries.length === 0 ? (
        <p className="m-0 py-4 text-sm text-(--muted)">
          {status
            ? "No messages like this."
            : "Nothing sent yet. Messages show here as they go out, and stay for 30 days."}
        </p>
      ) : (
        <>
          <ul className="m-0 list-none p-0" aria-label="Messages">
            {deliveries.map((delivery) => (
              <MessageRow
                key={delivery.id}
                delivery={delivery}
                onOpen={() => onOpen(delivery.id)}
              />
            ))}
          </ul>
          <InfiniteListEnd {...query} label="messages" />
        </>
      )}
      {isResending && (
        <ResendFailedModal
          webhook={webhook}
          onClose={() => setIsResending(false)}
          onDone={(message) => setNotice?.(message)}
        />
      )}
    </section>
  );
}
