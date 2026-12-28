import type { WebhookEndpointSummary } from "@veolms/contracts";

import { cn } from "../../lib/utils";
import { healthOf, type WebhookHealth } from "./webhookWords";

const DOTS: Readonly<Record<WebhookHealth["tone"], string>> = {
  good: "bg-emerald-500",
  quiet: "bg-(--muted)",
  warn: "bg-amber-500",
  bad: "bg-rose-500",
};

/** How a webhook is doing, in a line of plain words. */
export function WebhookHealthLine({
  webhook,
  className,
}: {
  webhook: WebhookEndpointSummary;
  className?: string;
}) {
  const { words, tone } = healthOf(webhook);
  return (
    <span className={cn("flex items-start gap-2 text-sm", className)}>
      <span
        aria-hidden
        className={cn(
          "mt-[calc(0.5lh-4px)] size-2 shrink-0 rounded-full",
          DOTS[tone],
        )}
      />
      <span
        className={cn(
          "min-w-0",
          tone === "quiet" ? "text-(--muted)" : "text-(--text-secondary)",
        )}
      >
        {words}
      </span>
    </span>
  );
}
