import { PaperPlaneTiltIcon as PaperPlaneTilt } from "@phosphor-icons/react/PaperPlaneTilt";
import {
  WEBHOOK_EVENT_LABELS,
  type WebhookEndpointSummary,
  type WebhookEventType,
} from "@veolms/contracts";
import { useState } from "react";

import { Button } from "../../components/Button";
import {
  filterControlClasses,
  filterSelectTriggerClasses,
} from "../../components/FilterBar";
import { LoadingSpinnerIcon } from "../../components/LoadingSpinner";
import { getApiError } from "../../lib/api-error";
import { useTestWebhook } from "../../services/webhooks";
import { ThemedSelect } from "../../ThemedSelect";
import { StatusLine } from "./StatusLine";
import { attemptWords, toolOf } from "./webhookWords";

/** Sends an example message now and says what came of it. */
export function WebhookTest({ webhook }: { webhook: WebhookEndpointSummary }) {
  const [chosen, setChosen] = useState<WebhookEventType | null>(null);
  const type =
    chosen && webhook.eventTypes.includes(chosen)
      ? chosen
      : webhook.eventTypes[0]!;
  const test = useTestWebhook();
  const attempt = test.data?.attempts.at(-1);
  return (
    <section aria-label="Test" className="grid gap-3">
      <p className="m-0 text-xs leading-5 text-(--muted)">
        Send an example with a made-up student, to see it arrive.
      </p>
      <div className="flex gap-2">
        <div className={`${filterControlClasses} min-w-0 flex-1`}>
          <ThemedSelect
            value={type}
            onValueChange={(value) => setChosen(value as WebhookEventType)}
            options={webhook.eventTypes.map(
              (item) => [item, WEBHOOK_EVENT_LABELS[item].name] as const,
            )}
            ariaLabel="Example to send"
            triggerClassName={`${filterSelectTriggerClasses} w-full`}
          />
        </div>
        <Button
          className="h-11 shrink-0 gap-1.5 rounded-xl px-4 text-sm font-semibold"
          disabled={test.isPending}
          aria-busy={test.isPending}
          onClick={() => test.mutate({ id: webhook.id, type })}
        >
          {test.isPending ? (
            <LoadingSpinnerIcon size={16} className="text-current!" />
          ) : (
            <PaperPlaneTilt size={16} weight="bold" aria-hidden />
          )}
          {test.isPending ? "Sending…" : "Send test"}
        </Button>
      </div>
      <div role="status">
        {test.isPending ? null : test.error ? (
          <StatusLine
            status={{ words: getApiError(test.error).message, tone: "bad" }}
          />
        ) : attempt ? (
          <StatusLine
            status={{
              words: attemptWords(attempt, toolOf(webhook.host)),
              tone: attempt.failure === null ? "good" : "bad",
            }}
          />
        ) : null}
      </div>
    </section>
  );
}
