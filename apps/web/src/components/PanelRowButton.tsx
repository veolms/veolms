import type { ReactNode } from "react";
import { CaretRightIcon as CaretRight } from "@phosphor-icons/react/CaretRight";

/**
 * The line at the left edge of the row that is open, for a `relative` row. It
 * takes the place of the line and the fill `item-look` gives every row.
 */
export const openRowLineClasses =
  "bg-none! data-open:before:absolute data-open:before:inset-y-0 data-open:before:left-0 data-open:before:w-1 data-open:before:bg-(--accent)";

/**
 * The name in a list row that opens the item in the `SidePanel`. Its press
 * area is the whole row, which must be `relative`; other controls in the row
 * are `relative` too, so that they stay above it.
 */
export function PanelRowButton({
  open,
  onOpen,
  children,
}: {
  open: boolean;
  onOpen: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      data-opens-row=""
      aria-expanded={open}
      onClick={onOpen}
      className="max-w-full min-w-0 cursor-pointer truncate text-left font-[inherit] text-inherit outline-none after:absolute after:inset-0 focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-(--accent)"
    >
      {children}
    </button>
  );
}

/**
 * At the right end of an `item-look` row: it opens beside the list. Only a
 * sign, clearer on hover and in the open row. It stays outside the row's
 * `relative` parts, so that a press on it reaches the row.
 */
export function PanelRowArrow() {
  return (
    <CaretRight
      size={15}
      weight="bold"
      aria-hidden="true"
      className="shrink-0 text-(--muted) transition-colors in-[.item-look[data-open]]:text-(--text) [@media(hover:hover)]:in-[.item-look:hover]:text-(--text)"
    />
  );
}
