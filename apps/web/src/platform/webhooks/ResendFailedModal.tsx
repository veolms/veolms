import { ArrowClockwiseIcon as ArrowClockwise } from "@phosphor-icons/react/ArrowClockwise";
import type { WebhookEndpointSummary } from "@veolms/contracts";
import { useState } from "react";

import {
  filterControlClasses,
  filterSelectTriggerClasses,
} from "../../components/FilterBar";
import { getApiError } from "../../lib/api-error";
import { useResendFailedWebhookMessages } from "../../services/webhooks";
import { ConfirmActionModal } from "../../shell/ConfirmActionModal";
import { ThemedSelect } from "../../ThemedSelect";
import { messagesWords } from "./webhookWords";

const PERIODS = [
  ["1", "From the last 24 hours"],
  ["7", "From the last 7 days"],
  ["30", "All of them (last 30 days)"],
] as const;

/** Asks which failed messages to send again, then queues them. */
export function ResendFailedModal({
  webhook,
  onClose,
  onDone,
}: {
  webhook: WebhookEndpointSummary;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const [days, setDays] = useState<string>("30");
  const resend = useResendFailedWebhookMessages();
  const confirm = () => {
    const now = Date.now();
    const period = {
      from: new Date(now - Number(days) * 86_400_000).toISOString(),
      to: new Date(now).toISOString(),
    };
    resend.mutate(
      { id: webhook.id, period },
      {
        onSuccess: ({ queued, more }) => {
          onDone(
            queued === 0
              ? "Nothing failed in that time."
              : `${messagesWords(queued)} will be sent again.${
                  more ? " There are more: do it once again for the rest." : ""
                }`,
          );
          onClose();
        },
        onError: (error) => {
          onDone(getApiError(error).message);
          onClose();
        },
      },
    );
  };
  return (
    <ConfirmActionModal
      id="resend-failed-webhooks"
      isOpen
      isPending={resend.isPending}
      onClose={onClose}
      onConfirm={confirm}
      icon={ArrowClockwise}
      title="Send failed messages again?"
      description={`${messagesWords(webhook.failedCount)} could not be delivered. A tool that already has one may skip it.`}
      cancelLabel="Cancel"
      confirmLabel="Send again"
      pendingLabel="Sending…"
    >
      <div className={filterControlClasses}>
        <ThemedSelect
          value={days}
          onValueChange={setDays}
          options={PERIODS}
          ariaLabel="Which messages"
          triggerClassName={`${filterSelectTriggerClasses} w-full`}
        />
      </div>
    </ConfirmActionModal>
  );
}
