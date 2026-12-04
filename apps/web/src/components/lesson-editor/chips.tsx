import type { ReactNode } from "react";
import "./lesson-editor.css";

const STATUS_DOTS = {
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
    <span className="inline-flex shrink-0 items-center gap-1.75 text-[0.8125rem] font-semibold whitespace-nowrap text-(--text-secondary)">
      <span
        aria-hidden="true"
        className={`h-2 w-2 shrink-0 rounded-full ${STATUS_DOTS[tone]}`}
      />
      {children}
    </span>
  );
}

const PILL_FILLS = {
  easy: "bg-(--pill-easy)",
  medium: "bg-(--pill-medium)",
  hard: "bg-(--pill-hard)",
  kind: "bg-(--pill-kind)",
} as const;

/** A level (Easy, Medium, Hard) or a kind (a question's type): solid, dark text. */
export function SolidPill({
  tone,
  children,
}: {
  tone: "easy" | "medium" | "hard" | "kind";
  children: ReactNode;
}) {
  return (
    <span
      className={`inline-flex h-5 shrink-0 items-center rounded-full px-2 text-xs font-bold whitespace-nowrap text-(--pill-ink) ${PILL_FILLS[tone]}`}
    >
      {children}
    </span>
  );
}
