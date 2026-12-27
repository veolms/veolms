import { useEffect, useState, type ReactNode } from "react";
import { FunnelIcon as Funnel } from "@phosphor-icons/react/Funnel";

import { FilterDropdown } from "./FilterDropdown";

/** In a narrow list each filter is a line of the window: its name, its choice, ›. */
export const filterLineClasses =
  "h-14! w-full rounded-none! border-0! border-b! border-[color-mix(in_srgb,var(--text)_8%,transparent)]! bg-transparent! px-4! text-sm! hover:bg-(--hover)! focus-visible:-outline-offset-2! [&>span:last-of-type]:ml-auto [&>span:last-of-type]:font-medium [&>span:last-of-type]:text-(--muted) [&>svg:last-child]:ml-0! [&>svg:last-child]:-rotate-90";
/**
 * The one filter button of a narrow list and the window it opens
 * (Students, Tasks). `children` are the filters, each a line.
 */
export function FilterWindow({
  inUse,
  of,
  showing,
  onReset,
  children,
}: {
  inUse: number;
  /** How many filters there are. */
  of: number;
  /** The line on top: how much of the list shows. */
  showing: ReactNode;
  onReset: () => void;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);

  // A tap outside puts everything away. The tap itself closes (and applies)
  // the menu on top; the window under it follows once that has happened.
  useEffect(() => {
    if (!open) return undefined;
    let timer = 0;
    const closeFromOutside = (event: MouseEvent) => {
      if (
        event.target instanceof Element &&
        event.target.closest(
          "[data-slot=drawer-popup], [data-slot=popover-content]",
        )
      )
        return;
      timer = window.setTimeout(() => setOpen(false), 0);
    };
    window.addEventListener("click", closeFromOutside, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("click", closeFromOutside, true);
    };
  }, [open]);

  return (
    <FilterDropdown
      open={open}
      onOpenChange={setOpen}
      label={inUse > 0 ? `Filters, ${inUse} in use` : "Filters"}
      align="end"
      hideCaret
      triggerClassName="relative w-11 shrink-0 justify-center px-0! not-data-open:border-[color-mix(in_srgb,var(--accent)_20%,transparent)]! not-data-open:not-hover:bg-[color-mix(in_srgb,var(--surface-strong)_72%,var(--canvas))]!"
      contentClassName="w-88"
      trigger={
        <>
          <Funnel size={19} aria-hidden="true" />
          {inUse > 0 ? (
            <span
              aria-hidden="true"
              className="absolute -top-1.5 -right-1.5 grid size-5 place-items-center rounded-full bg-(--accent) text-[0.6875rem] font-bold text-(--on-accent)"
            >
              {inUse}
            </span>
          ) : null}
        </>
      }
    >
      <p
        aria-live="polite"
        className="m-0 min-h-10 border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)] px-4 py-3 text-xs text-(--muted)"
      >
        {showing}
      </p>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        {children}
      </div>
      <div className="flex items-center gap-2 px-4 py-3">
        <span className="mr-auto text-xs text-(--muted)" aria-live="polite">
          {inUse} of {of} in use
        </span>
        <button
          type="button"
          onClick={onReset}
          className="h-9 rounded-lg px-3 text-sm font-semibold text-[color-mix(in_srgb,var(--accent-ink,var(--accent))_55%,var(--text))] hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-(--accent)"
        >
          Reset
        </button>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="h-9 rounded-lg bg-(--accent) px-4 text-sm font-bold text-(--on-accent) hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)"
        >
          Done
        </button>
      </div>
    </FilterDropdown>
  );
}
