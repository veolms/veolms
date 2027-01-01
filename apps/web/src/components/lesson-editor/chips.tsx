import "./lesson-editor.css";

/** A status dot (or ring) of each tone. */
export const STATUS_DOTS = {
  live: "bg-(--status-live)",
  draft: "shadow-[inset_0_0_0_2px_var(--status-draft)]",
  changes: "bg-(--status-changes)",
} as const;

/**
 * A status: a dot and a word, no fill. "Published" or "Live" (green dot),
 * "Draft" (a ring), "Unpublished changes" (amber dot).
 */
export function StatusWord({
  tone,
  children,
}: {
  tone: "live" | "draft" | "changes";
  children: string;
}) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1.75 text-[calc(0.8125rem*var(--le-scale,1))] font-semibold whitespace-nowrap text-(--text-secondary)">
      <span
        aria-hidden="true"
        className={`h-2 w-2 shrink-0 rounded-full ${STATUS_DOTS[tone]}`}
      />
      {children}
    </span>
  );
}
