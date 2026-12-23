import type {
  WhatsAppTemplateDetail,
  WhatsAppTemplateDraft,
} from "@veolms/contracts";
import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { ClockIcon as Clock } from "@phosphor-icons/react/Clock";
import { XCircleIcon as XCircle } from "@phosphor-icons/react/XCircle";

import { cn } from "../../../lib/utils";
import { surfaceClass } from "../../../workshops/workshopHelpers";
import {
  rejectionText,
  templateStatusLabel,
  templateStatusTone,
} from "../whatsappHelpers";
import { StatusChip } from "../../marketingUi";
import { IdentityCard } from "./IdentityCard";

const RESULTS = {
  waiting: {
    Icon: Clock,
    color: "text-amber-500",
    title: "Your template is in review",
    text: "Usually decided within minutes, sometimes 24 hours. This page updates by itself.",
  },
  approved: {
    Icon: CheckCircle,
    color: "text-emerald-500",
    title: "Your template is active",
    text: "You can send it now.",
  },
  rejected: {
    Icon: XCircle,
    color: "text-rose-500",
    title: "Meta didn’t approve this template",
    text: "",
  },
} as const;

/** The last step: sent, and what Meta has decided so far. */
export function SubmitStep({
  draft,
  template,
}: {
  draft: WhatsAppTemplateDraft;
  template: WhatsAppTemplateDetail;
}) {
  const { status, quality } = template;
  const { Icon, color, title, text } =
    RESULTS[
      status === "approved" || status === "rejected" ? status : "waiting"
    ];
  return (
    <>
      <IdentityCard draft={draft} />
      <section
        aria-live="polite"
        className={cn(
          surfaceClass,
          "grid justify-items-center gap-2 px-5 py-10 text-center sm:py-14",
        )}
      >
        <Icon size={52} weight="fill" aria-hidden="true" className={color} />
        <h2 className="mt-2 mb-0 text-lg font-bold text-(--text)">{title}</h2>
        <p className="m-0 max-w-md text-sm leading-6 text-(--muted)">
          {status === "rejected"
            ? rejectionText(
                template.rejectionReason ||
                  "Meta gave no reason. Check the wording and try again.",
              )
            : text}
        </p>
        <div className="mt-2">
          <StatusChip tone={templateStatusTone(status, quality)}>
            {templateStatusLabel(status, quality)}
          </StatusChip>
        </div>
      </section>
    </>
  );
}
