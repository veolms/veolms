import { CaretDownIcon as CaretDown } from "@phosphor-icons/react/CaretDown";
import { useState } from "react";

import { WEBHOOKS_GUIDE_URL } from "./webhookWords";

const TOOLS = [
  [
    "Zapier",
    "New Zap, trigger “Webhooks by Zapier”, event “Catch Hook”. Continue to the Test tab and copy the URL. Needs a paid Zapier plan.",
  ],
  [
    "Pabbly Connect",
    "New workflow, trigger “Webhook by Pabbly”, event “Catch Webhook”. Copy the webhook URL.",
  ],
  [
    "Make",
    "New scenario, app “Webhooks”, trigger “Custom webhook”. Press Add, save, and copy the address.",
  ],
  [
    "n8n",
    "Add a “Webhook” node, set its method to POST, publish the workflow and copy the Production URL.",
  ],
] as const;

/** Where each tool shows the address to paste: closed at first. */
export function WebhookToolSteps() {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <div>
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={() => setIsOpen(!isOpen)}
        className="flex min-h-10 cursor-pointer items-center gap-1.5 border-none bg-transparent p-0 text-xs font-semibold text-(--accent-ink,var(--accent))"
      >
        Where do I find it?
        <CaretDown
          size={12}
          weight="bold"
          aria-hidden
          className={isOpen ? "rotate-180" : undefined}
        />
      </button>
      {isOpen && (
        <dl className="m-0 grid gap-3 text-xs leading-5 text-(--muted)">
          {TOOLS.map(([tool, steps]) => (
            <div key={tool}>
              <dt className="font-semibold text-(--text)">{tool}</dt>
              <dd className="m-0">{steps}</dd>
            </div>
          ))}
          <a
            href={WEBHOOKS_GUIDE_URL}
            target="_blank"
            rel="noreferrer"
            className="font-semibold text-(--accent-ink,var(--accent))"
          >
            The full guide
          </a>
        </dl>
      )}
    </div>
  );
}
