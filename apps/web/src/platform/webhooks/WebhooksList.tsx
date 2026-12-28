import type { WebhookEndpointSummary } from "@veolms/contracts";
import type { KeyboardEvent } from "react";

import { ElevatedCard } from "../../components/ElevatedCard";
import { SettingsToggle } from "../../settings/SettingsControls";
import { WebhookHealthLine } from "./WebhookHealthLine";
import { eventNames } from "./webhookWords";

function WebhookRow({
  webhook,
  isOpen,
  isBusy,
  onOpen,
  onSwitch,
}: {
  webhook: WebhookEndpointSummary;
  isOpen: boolean;
  isBusy: boolean;
  onOpen: () => void;
  onSwitch: (on: boolean) => void;
}) {
  const open = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onOpen();
    }
  };
  return (
    <li className="border-b border-[color-mix(in_srgb,var(--text)_6%,transparent)] last:border-b-0">
      <div
        className="item-look flex items-center gap-4 pr-4 sm:pr-5"
        data-open={isOpen ? "" : undefined}
      >
        <div
          role="button"
          tabIndex={0}
          aria-label={`Open ${webhook.name}`}
          onClick={onOpen}
          onKeyDown={open}
          className="grid min-w-0 flex-1 cursor-pointer gap-1 py-4 pl-4 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-(--accent) sm:pl-5"
        >
          <span className="truncate text-sm font-semibold text-(--text)">
            {webhook.name}
          </span>
          <span className="truncate text-xs text-(--muted)">
            {webhook.host} · {eventNames(webhook.eventTypes)}
          </span>
          <WebhookHealthLine webhook={webhook} className="text-xs" />
        </div>
        <SettingsToggle
          checked={webhook.state === "on"}
          disabled={isBusy}
          label={`${webhook.name} is on`}
          onChange={onSwitch}
        />
      </div>
    </li>
  );
}

/** Every webhook: its name, where it sends, how it is doing, on or off. */
export function WebhooksList({
  webhooks,
  openId,
  busyId,
  onOpen,
  onSwitch,
}: {
  webhooks: readonly WebhookEndpointSummary[];
  openId: string | null;
  busyId: string | null;
  onOpen: (webhook: WebhookEndpointSummary) => void;
  onSwitch: (webhook: WebhookEndpointSummary, on: boolean) => void;
}) {
  return (
    <ElevatedCard as="div" className="overflow-hidden">
      <ul className="m-0 list-none p-0" aria-label="Webhooks">
        {webhooks.map((webhook) => (
          <WebhookRow
            key={webhook.id}
            webhook={webhook}
            isOpen={webhook.id === openId}
            isBusy={webhook.id === busyId}
            onOpen={() => onOpen(webhook)}
            onSwitch={(on) => onSwitch(webhook, on)}
          />
        ))}
      </ul>
    </ElevatedCard>
  );
}
