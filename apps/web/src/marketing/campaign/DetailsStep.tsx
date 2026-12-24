import {
  MARKETING_DESCRIPTION_MAX,
  MARKETING_NAME_MAX,
} from "@veolms/contracts";
import { EnvelopeSimpleIcon as Envelope } from "@phosphor-icons/react/EnvelopeSimple";
import { WhatsappLogoIcon as WhatsApp } from "@phosphor-icons/react/WhatsappLogo";

import { cn } from "../../lib/utils";
import { fieldClass } from "../../workshops/workshopHelpers";
import type { MarketingChannel } from "../marketingHelpers";
import { EditorCard, FieldLabel } from "../marketingUi";

export interface CampaignDetails {
  name: string;
  description: string;
}

const CHANNELS = [
  {
    id: "email",
    label: "Email",
    text: "Long messages with pictures.",
    Icon: Envelope,
  },
  {
    id: "whatsapp",
    label: "WhatsApp",
    text: "Short messages. Meta charges for each.",
    Icon: WhatsApp,
  },
] as const;

/** A campaign's name, description and how it goes out. */
export function DetailsStep({
  value,
  onChange,
  channel,
  onChannel,
}: {
  value: CampaignDetails;
  onChange: (changes: Partial<CampaignDetails>) => void;
  channel: MarketingChannel;
  /** Left out once the campaign exists: its method is then fixed. */
  onChannel?: (channel: MarketingChannel) => void;
}) {
  return (
    <div className="grid max-w-3xl gap-5">
      <EditorCard title="Campaign">
        <div className="min-w-0">
          <FieldLabel
            htmlFor="campaign-name"
            hint={`${value.name.length}/${MARKETING_NAME_MAX}`}
          >
            Name
          </FieldLabel>
          <input
            id="campaign-name"
            value={value.name}
            maxLength={MARKETING_NAME_MAX}
            placeholder="Diwali offer"
            autoComplete="off"
            onChange={(event) => onChange({ name: event.target.value })}
            className={`${fieldClass} w-full`}
          />
        </div>
        <div className="min-w-0">
          <FieldLabel
            htmlFor="campaign-description"
            optional
            hint={`${value.description.length}/${MARKETING_DESCRIPTION_MAX}`}
          >
            Description
          </FieldLabel>
          <textarea
            id="campaign-description"
            value={value.description}
            maxLength={MARKETING_DESCRIPTION_MAX}
            rows={3}
            placeholder="A note for your team"
            onChange={(event) => onChange({ description: event.target.value })}
            className={`${fieldClass} h-auto! w-full resize-y py-2.5`}
          />
        </div>
      </EditorCard>
      <EditorCard title="Send by">
        <div
          role="radiogroup"
          aria-label="Send by"
          className="grid gap-3 sm:grid-cols-2"
        >
          {CHANNELS.map(({ id, label, text, Icon }) => {
            const chosen = channel === id;
            return (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={chosen}
                disabled={!onChannel && !chosen}
                onClick={() => onChannel?.(id)}
                className={cn(
                  "flex min-h-16 items-center gap-3 rounded-xl border px-4 py-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-(--accent) disabled:opacity-45",
                  onChannel ? "cursor-pointer" : "cursor-default",
                  chosen
                    ? "border-(--accent) bg-(--accent)/8"
                    : "border-[color-mix(in_srgb,var(--text)_12%,transparent)] bg-transparent enabled:hover:border-(--accent)/40",
                )}
              >
                <Icon
                  size={26}
                  weight={chosen ? "fill" : "regular"}
                  aria-hidden="true"
                  className={cn(
                    "shrink-0",
                    chosen ? "text-(--accent)" : "text-(--muted)",
                  )}
                />
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-(--text)">
                    {label}
                  </span>
                  <span className="block text-xs text-(--muted)">{text}</span>
                </span>
              </button>
            );
          })}
        </div>
      </EditorCard>
    </div>
  );
}
