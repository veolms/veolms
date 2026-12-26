import { CheckIcon as Check } from "@phosphor-icons/react/Check";

import { Button } from "../../../components/Button";
import { cn } from "../../../lib/utils";
import type { NavigateTo } from "../../../routing/navigation";
import { useWhatsAppTemplates } from "../../../services/whatsapp-marketing";
import { Bone } from "../../MarketingSkeletons";
import {
  WHATSAPP_NEW_TEMPLATE_PATH,
  WHATSAPP_TEMPLATES_PATH,
} from "../whatsappHelpers";

const STEPS = [
  { title: "Create a template", text: "Write the message once." },
  { title: "Meta checks it", text: "Often minutes, up to a day." },
  { title: "Send a campaign", text: "Choose who gets it, and when." },
] as const;

/** Before the first campaign: the three steps, and the next one to take. */
export function WhatsAppEasyStart({
  onStart,
  onNavigatePage,
}: {
  onStart: () => void;
  onNavigatePage?: NavigateTo;
}) {
  const list = useWhatsAppTemplates({});
  const own = (list.data?.pages.flatMap((page) => page.templates) ?? []).filter(
    (template) => !template.locked,
  );
  // -1: not known yet, so no step is marked.
  const step = list.isPending
    ? -1
    : own.some((template) => template.status === "approved")
      ? 2
      : own.some((template) => template.status === "pending")
        ? 1
        : 0;
  const next = [
    own.length
      ? {
          label: "Open templates",
          go: () => onNavigatePage?.(WHATSAPP_TEMPLATES_PATH),
        }
      : {
          label: "Create template",
          go: () => onNavigatePage?.(WHATSAPP_NEW_TEMPLATE_PATH),
        },
    {
      label: "See its status",
      go: () => onNavigatePage?.(WHATSAPP_TEMPLATES_PATH),
    },
    { label: "New campaign", go: onStart },
  ][step];
  return (
    <div className="grid justify-items-center gap-6 px-4 py-10 sm:py-14">
      <h2 className="m-0 text-center text-base font-semibold text-(--text)">
        Your first WhatsApp campaign
      </h2>
      <ol className="m-0 grid w-full max-w-3xl list-none gap-3 p-0 @2xl:grid-cols-3">
        {STEPS.map((item, index) => (
          <li
            key={item.title}
            aria-current={index === step ? "step" : undefined}
            className={cn(
              "flex gap-3 rounded-xl border p-4",
              index === step
                ? "border-(--accent)/50 bg-(--accent)/6"
                : "border-[color-mix(in_srgb,var(--text)_8%,transparent)]",
            )}
          >
            <span
              className={cn(
                "grid size-6 shrink-0 place-items-center rounded-full text-xs font-bold",
                index < step
                  ? "bg-emerald-500/15 text-emerald-500"
                  : index === step
                    ? "bg-(--accent) text-(--on-accent)"
                    : "bg-[color-mix(in_srgb,var(--text)_8%,transparent)] text-(--muted)",
              )}
            >
              {index < step ? (
                <Check size={13} weight="bold" aria-label="Done" />
              ) : (
                index + 1
              )}
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-(--text)">
                {item.title}
              </span>
              <span className="mt-0.5 block text-[13px] text-(--muted)">
                {item.text}
              </span>
            </span>
          </li>
        ))}
      </ol>
      {next ? (
        <Button onClick={next.go}>{next.label}</Button>
      ) : (
        <span role="status" aria-label="Loading">
          <Bone className="h-10 w-40 rounded-xl" />
        </span>
      )}
    </div>
  );
}
