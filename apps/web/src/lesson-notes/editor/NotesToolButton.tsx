import type { ReactNode } from "react";

/** The look of a small editor tool, as in the discussions' formatting bar. */
export function notesToolClass(active: boolean): string {
  return `grid size-8 shrink-0 place-items-center rounded-md transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--accent) disabled:cursor-not-allowed disabled:opacity-35 ${
    active
      ? "bg-(--accent-soft) text-(--accent-ink,var(--accent))"
      : "text-(--text-secondary) hover:bg-(--hover) hover:text-(--text)"
  }`;
}

/**
 * One tool in the notes toolbar. It does not take the focus from the
 * text, so the selection it acts on stays where it was. A tool that is on
 * or off (bold, a list) passes `active` and is announced as pressed or
 * not; one that only does something (insert a table) leaves it out.
 * `tooltip` replaces the label as the tooltip (why a tool is off, say).
 */
export function NotesToolButton({
  label,
  tooltip,
  active,
  disabled = false,
  onClick,
  children,
}: {
  label: string;
  tooltip?: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={tooltip ?? label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      className={notesToolClass(active ?? false)}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

/** A thin line between groups of tools. */
export function NotesToolDivider() {
  return (
    <span
      aria-hidden="true"
      className="mx-1 h-5 w-px shrink-0 bg-[color-mix(in_srgb,var(--text)_12%,transparent)]"
    />
  );
}
