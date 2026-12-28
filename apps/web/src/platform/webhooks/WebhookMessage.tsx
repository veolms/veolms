import { ArrowClockwiseIcon as ArrowClockwise } from "@phosphor-icons/react/ArrowClockwise";
import { ArrowLeftIcon as ArrowLeft } from "@phosphor-icons/react/ArrowLeft";
import {
  WEBHOOK_EVENT_LABELS,
  type WebhookAttempt,
  type WebhookDelivery,
  type WebhookEndpointSummary,
} from "@veolms/contracts";

import { Button } from "../../components/Button";
import { LoadError } from "../../components/LoadError";
import { CenteredLoadingSpinner } from "../../components/LoadingSpinner";
import { SidePanelHeader } from "../../components/SidePanel";
import { TimeAgo } from "../../components/TimeAgo";
import { getApiError } from "../../lib/api-error";
import {
  useResendWebhookMessage,
  useWebhookDelivery,
} from "../../services/webhooks";
import { StatusLine } from "./StatusLine";
import { MessageText } from "./WebhookForDevelopers";
import { attemptWords, deliveryStatusOf } from "./webhookWords";

const headingClass = "m-0 text-sm font-semibold text-(--text)";

/** The same text, spread over lines to read; as it is when it is not JSON. */
function readable(message: string): string {
  try {
    return JSON.stringify(JSON.parse(message), null, 2);
  } catch {
    return message;
  }
}

function Try({ attempt, host }: { attempt: WebhookAttempt; host: string }) {
  return (
    <li className="grid gap-1.5 border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)] py-3 last:border-b-0">
      <div className="flex items-start justify-between gap-3">
        <StatusLine
          status={{
            words: attemptWords(attempt, host),
            tone: attempt.failure === null ? "good" : "bad",
          }}
        />
        <TimeAgo
          value={attempt.startedAt}
          className="shrink-0 text-xs leading-5 text-(--muted)"
        />
      </div>
      {attempt.responseText && (
        <p className="m-0 line-clamp-6 pl-4 font-mono text-xs break-words whitespace-pre-wrap text-(--muted)">
          {attempt.responseText}
        </p>
      )}
    </li>
  );
}

function MessageDetails({
  delivery,
  webhook,
}: {
  delivery: WebhookDelivery;
  webhook: WebhookEndpointSummary;
}) {
  // The newest first, as the list has it.
  const tries = [...delivery.attempts].reverse();
  return (
    <>
      <div className="grid gap-1.5">
        <p className="m-0 text-base font-bold text-(--text)">
          {WEBHOOK_EVENT_LABELS[delivery.eventType].name}
          {delivery.reason === "test" && (
            <span className="font-normal text-(--muted)"> · Test</span>
          )}
        </p>
        <StatusLine status={deliveryStatusOf(delivery)} />
      </div>
      {tries.length > 0 && (
        <section className="grid">
          <h3 className={headingClass}>Tries</h3>
          <ul className="m-0 list-none p-0">
            {tries.map((attempt) => (
              <Try key={attempt.id} attempt={attempt} host={webhook.host} />
            ))}
          </ul>
        </section>
      )}
      <section className="grid gap-2">
        <h3 className={headingClass}>What was sent</h3>
        <MessageText text={readable(delivery.message)} label="What was sent" />
      </section>
    </>
  );
}

/** One message: what was sent, each try with its answer, and sending it again. */
export function WebhookMessage({
  id,
  webhook,
  onOpen,
}: {
  id: string;
  webhook: WebhookEndpointSummary;
  /** Another message, or null for the webhook itself. */
  onOpen: (id: string | null) => void;
}) {
  const query = useWebhookDelivery(id);
  const resend = useResendWebhookMessage();
  // Of the webhook that was open before, after a step to the next one.
  const delivery =
    query.data?.endpointId === webhook.id ? query.data : undefined;
  const isQueued =
    delivery?.status === "waiting" || delivery?.status === "sending";

  return (
    <>
      <SidePanelHeader title={webhook.name} />
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-5">
        <button
          type="button"
          onClick={() => onOpen(null)}
          className="-my-2 flex min-h-10 cursor-pointer items-center gap-1.5 self-start border-none bg-transparent p-0 text-sm font-semibold text-(--accent-ink,var(--accent))"
        >
          <ArrowLeft size={14} weight="bold" aria-hidden />
          All messages
        </button>
        {delivery ? (
          <MessageDetails delivery={delivery} webhook={webhook} />
        ) : query.isPending ? (
          <CenteredLoadingSpinner
            label="Loading the message"
            className="py-16"
          />
        ) : (
          <LoadError
            subject="this message"
            message="It is not one of this webhook's messages."
            error={query.error}
            onRetry={query.isError ? () => void query.refetch() : undefined}
            retrying={query.isFetching}
          />
        )}
      </div>
      {delivery && delivery.reason !== "test" && !isQueued && (
        <div className="grid gap-2 border-t border-[color-mix(in_srgb,var(--text)_9%,transparent)] p-4">
          {resend.error && (
            <p role="alert" className="m-0 text-sm font-semibold text-rose-500">
              {getApiError(resend.error).message}
            </p>
          )}
          <div className="flex items-center justify-between gap-3">
            <p className="m-0 text-xs leading-5 text-(--muted)">
              {webhook.state === "on"
                ? "A tool that already has it may skip it."
                : "It goes out once the webhook is turned on."}
            </p>
            <Button
              className="h-10 shrink-0 gap-1.5 rounded-[10px] px-4 text-sm font-semibold"
              disabled={resend.isPending}
              onClick={() =>
                resend.mutate(id, { onSuccess: (queued) => onOpen(queued.id) })
              }
            >
              <ArrowClockwise size={16} weight="bold" aria-hidden />
              {resend.isPending ? "Sending…" : "Send again"}
            </Button>
          </div>
        </div>
      )}
    </>
  );
}
