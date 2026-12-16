import type { ReactNode } from "react";
import { ListDashesIcon as ListDashes } from "@phosphor-icons/react/ListDashes";
import { STATUS_DOTS } from "./chips";
import { NumberTile } from "./NumberTile";

/** Hidden while the inner list is a strip (only the numbers show). */
export const STRIP_HIDDEN =
  "transition-opacity duration-160 motion-reduce:transition-none [:where([data-list-state=strip])_&]:pointer-events-none [:where([data-list-state=strip])_&]:opacity-0";

/**
 * One row of an inner list (a quiz, a lab): its number, its title with a
 * status dot at the far right, and a plain line of facts under the title.
 * The status word is there for screen readers only; the dot shows it. In
 * the strip only the number shows.
 */
export function InnerListItem({
  number,
  title,
  line,
  status,
  selected,
  onSelect,
}: {
  number: number;
  title: string;
  /** The second line, in plain words ("Function · Easy"). */
  line: ReactNode;
  status?: { tone: "live" | "draft" | "changes"; label: string };
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      aria-current={selected ? "true" : undefined}
      title={title}
      onClick={onSelect}
      className={`grid w-full cursor-pointer grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 rounded-xl p-3 text-left transition-colors motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--accent) [:where([data-list-state=strip])_&]:bg-transparent ${
        selected
          ? "bg-(--selected) text-(--text)"
          : "text-(--text-secondary) hover:bg-(--track)"
      }`}
    >
      <span className="row-span-2 self-start">
        <NumberTile n={number} selected={selected} size="md" />
      </span>
      <strong
        className={`truncate text-[calc(0.84375rem*var(--le-scale,1))] leading-snug font-semibold text-(--text) ${STRIP_HIDDEN}`}
      >
        {title}
      </strong>
      {status ? (
        <span className={`inline-flex items-center ${STRIP_HIDDEN}`}>
          <span
            aria-hidden="true"
            className={`h-2 w-2 shrink-0 rounded-full ${STATUS_DOTS[status.tone]}`}
          />
          <span className="sr-only">{status.label}</span>
        </span>
      ) : (
        <span />
      )}
      <span
        className={`col-span-2 col-start-2 min-w-0 text-xs leading-snug text-(--muted) ${STRIP_HIDDEN}`}
      >
        {line}
      </span>
    </button>
  );
}

/**
 * The part header's way back to a closed inner list ("Quiz list", "Lab
 * list"): the list has no control of its own while it is closed.
 */
export function InnerListReopenButton({
  listId,
  onOpen,
  children,
}: {
  /** The list's `id`. */
  listId: string;
  onOpen: () => void;
  children: string;
}) {
  return (
    <button
      type="button"
      aria-expanded={false}
      aria-controls={listId}
      onClick={onOpen}
      className="inline-flex h-8.5 shrink-0 cursor-pointer items-center gap-1.75 rounded-lg px-3 text-[calc(0.84rem*var(--le-scale,1))] font-semibold whitespace-nowrap text-(--text-secondary) transition-colors motion-reduce:transition-none hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)"
    >
      <ListDashes size={16} weight="bold" aria-hidden="true" />
      {children}
    </button>
  );
}
