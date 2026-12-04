import type { ReactNode } from "react";
import { ListDashesIcon as ListDashes } from "@phosphor-icons/react/ListDashes";

/** Hidden while the inner list is a strip (only the numbers show). */
export const STRIP_HIDDEN =
  "transition-opacity duration-160 motion-reduce:transition-none [:where([data-list-state=strip])_&]:pointer-events-none [:where([data-list-state=strip])_&]:opacity-0";

/**
 * One row of an inner list (a quiz, a lab): its number, its title and a
 * line of facts, with an optional line under them. In the strip only the
 * number shows.
 */
export function InnerListItem({
  number,
  title,
  facts,
  footnote,
  selected,
  onSelect,
}: {
  number: number;
  title: string;
  facts: ReactNode;
  footnote?: ReactNode;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      aria-current={selected ? "true" : undefined}
      title={title}
      onClick={onSelect}
      className={`flex w-full cursor-pointer items-start gap-3 rounded-xl py-2.5 pr-2.5 pl-0.5 text-left transition-colors motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--accent) [:where([data-list-state=strip])_&]:bg-transparent ${
        selected
          ? "bg-(--selected) text-(--text)"
          : "text-(--text-secondary) hover:bg-(--track)"
      }`}
    >
      <span
        className={`grid h-8 w-8 shrink-0 place-items-center rounded-[9px] text-[0.8125rem] font-bold ${
          selected
            ? "bg-(--accent) text-(--on-accent)"
            : "bg-(--surface-strong) text-(--text-secondary)"
        }`}
      >
        {number}
      </span>
      <span className={`grid min-w-0 flex-1 gap-1 ${STRIP_HIDDEN}`}>
        <strong className="truncate text-sm font-semibold text-(--text)">
          {title}
        </strong>
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-(--muted)">
          {facts}
        </span>
        {footnote}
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
      className="inline-flex h-8.5 shrink-0 cursor-pointer items-center gap-1.75 rounded-lg px-3 text-[0.84rem] font-semibold whitespace-nowrap text-(--text-secondary) transition-colors motion-reduce:transition-none hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)"
    >
      <ListDashes size={16} weight="bold" aria-hidden="true" />
      {children}
    </button>
  );
}
