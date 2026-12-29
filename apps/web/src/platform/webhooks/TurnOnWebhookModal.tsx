import { PowerIcon as Power } from "@phosphor-icons/react/Power";
import type { WebhookEndpointSummary } from "@veolms/contracts";
import { useState } from "react";

import { getApiError } from "../../lib/api-error";
import { useSwitchWebhook } from "../../services/webhooks";
import { ChoiceCard, RadioGroup } from "../../settings/SettingsControls";
import { ConfirmActionModal } from "../../shell/ConfirmActionModal";
import { messagesWords } from "./webhookWords";

/** Asks what becomes of the messages that wait, then turns a webhook on. */
function TurnOnWebhookModal({
  webhook,
  onClose,
  onTurnOn,
}: {
  webhook: WebhookEndpointSummary;
  onClose: () => void;
  onTurnOn: (waiting: "send" | "skip") => void;
}) {
  const [waiting, setWaiting] = useState<"send" | "skip">("send");
  const messages = messagesWords(webhook.waitingCount);
  return (
    <ConfirmActionModal
      id="turn-on-webhook"
      isOpen
      onClose={onClose}
      onConfirm={() => onTurnOn(waiting)}
      closeOnConfirm
      icon={Power}
      title={`Turn on ${webhook.name}?`}
      description={`${messages} waited while it was not sending. What should happen to them?`}
      cancelLabel="Cancel"
      confirmLabel="Turn on"
      pendingLabel="Turning on…"
    >
      <RadioGroup label="Waiting messages" className="grid gap-2">
        <ChoiceCard
          checked={waiting === "send"}
          onChange={() => setWaiting("send")}
          label={`Send the ${messages}`}
          note="The oldest go first."
        />
        <ChoiceCard
          checked={waiting === "skip"}
          onChange={() => setWaiting("skip")}
          label="Skip them"
          note="Only new events are sent."
        />
      </RadioGroup>
    </ConfirmActionModal>
  );
}

/**
 * Turning a webhook on and off, for the list and the panel: `ask` is the
 * question to draw while messages wait.
 */
export function useWebhookSwitch(onError: (message: string) => void) {
  const change = useSwitchWebhook();
  const [asking, setAsking] = useState<WebhookEndpointSummary | null>(null);
  const failed = {
    onError: (error: unknown) => onError(getApiError(error).message),
  };
  const turnOn = (id: string, waiting: "send" | "skip") =>
    change.mutate({ id, on: true, waiting }, failed);

  return {
    isPending: change.isPending,
    /** The one being changed now. */
    pendingId: change.isPending ? change.variables.id : null,
    set(webhook: WebhookEndpointSummary, on: boolean) {
      if (!on) change.mutate({ id: webhook.id, on: false }, failed);
      else if (webhook.waitingCount > 0) setAsking(webhook);
      else turnOn(webhook.id, "send");
    },
    question: asking && (
      <TurnOnWebhookModal
        webhook={asking}
        onClose={() => setAsking(null)}
        onTurnOn={(waiting) => turnOn(asking.id, waiting)}
      />
    ),
  };
}
