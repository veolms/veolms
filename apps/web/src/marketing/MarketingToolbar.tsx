import type { ReactNode } from "react";

import { FilterChips } from "../components/FilterChips";
import type { NavigateTo } from "../routing/navigation";
import {
  EMAIL_TEMPLATES_PATH,
  MARKETING_AUTOMATIONS_PATH,
  MARKETING_PATH,
  leadsPathOf,
  type MarketingChannel,
} from "./marketingHelpers";
import {
  WHATSAPP_PATH,
  WHATSAPP_TEMPLATES_PATH,
} from "./whatsapp/whatsappHelpers";

export type MarketingSection =
  "campaigns" | "automations" | "templates" | "leads";

const SECTIONS: Record<
  MarketingChannel,
  readonly { id: MarketingSection; label: string; path: string }[]
> = {
  email: [
    { id: "campaigns", label: "Campaigns", path: MARKETING_PATH },
    {
      id: "automations",
      label: "Automations",
      path: MARKETING_AUTOMATIONS_PATH,
    },
    { id: "templates", label: "Templates", path: EMAIL_TEMPLATES_PATH },
    { id: "leads", label: "Leads", path: leadsPathOf("email") },
  ],
  whatsapp: [
    { id: "campaigns", label: "Campaigns", path: WHATSAPP_PATH },
    { id: "templates", label: "Templates", path: WHATSAPP_TEMPLATES_PATH },
    { id: "leads", label: "Leads", path: leadsPathOf("whatsapp") },
  ],
};

/** A channel's parts on the left, what to do in the chosen one on the right. */
export function MarketingToolbar({
  channel,
  section,
  onNavigatePage,
  children,
}: {
  channel: MarketingChannel;
  section: MarketingSection;
  onNavigatePage?: NavigateTo;
  /** The part's own buttons. */
  children?: ReactNode;
}) {
  const sections = SECTIONS[channel];
  return (
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
      <FilterChips
        ariaLabel={channel === "email" ? "Email" : "WhatsApp"}
        value={section}
        items={sections}
        onChange={(next) =>
          onNavigatePage?.(sections.find((item) => item.id === next)!.path)
        }
      />
      {children ? (
        <div className="ml-auto flex items-center gap-2">{children}</div>
      ) : null}
    </div>
  );
}
