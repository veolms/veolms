import { cn } from "../../lib/utils";
import type { WebhookHealth } from "./webhookWords";

const DOTS: Readonly<Record<WebhookHealth["tone"], string>> = {
  good: "bg-emerald-500",
  quiet: "bg-(--muted)",
  warn: "bg-amber-500",
  bad: "bg-rose-500",
};

/** How something is doing, in a line of plain words behind a coloured dot. */
export function StatusLine({
  status: { words, tone },
  className,
}: {
  status: WebhookHealth;
  className?: string;
}) {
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
