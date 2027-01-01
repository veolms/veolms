import type { WhatsAppTemplateDraft } from "@veolms/contracts";

import { cn } from "../../../lib/utils";
import { surfaceClass } from "../../../workshops/workshopHelpers";
import { CATEGORY_LABELS, KIND_LABELS, languageName } from "../whatsappHelpers";
import { CATEGORY_ICONS } from "./templateTypes";

/** Which template this is, at the top of the steps after the first. */
export function IdentityCard({ draft }: { draft: WhatsAppTemplateDraft }) {
  const Icon = CATEGORY_ICONS[draft.category];
  return (
    <div
      className={cn(
        surfaceClass,
        "flex min-w-0 items-center gap-3 p-4 sm:px-5",
      )}
    >
      <span
        aria-hidden="true"
        className="grid size-12 shrink-0 place-items-center rounded-lg bg-(--accent) text-(--on-accent)"
      >
        <Icon size={24} weight="fill" />
      </span>
      <div className="min-w-0">
        <p className="m-0 text-lg leading-6 font-bold break-all text-(--text)">
          {draft.name || "your_template_name"} • {languageName(draft.language)}
        </p>
        <p className="mt-0.5 mb-0 text-xs text-(--muted)">
          {CATEGORY_LABELS[draft.category]} • {KIND_LABELS[draft.kind]}
        </p>
      </div>
    </div>
  );
}
