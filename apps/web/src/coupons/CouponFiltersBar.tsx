import { useEffect, useState } from "react";
import { FunnelIcon as Funnel } from "@phosphor-icons/react/Funnel";
import { MagnifyingGlassIcon as MagnifyingGlass } from "@phosphor-icons/react/MagnifyingGlass";
import { XIcon as X } from "@phosphor-icons/react/X";

import { FilterBar, filterControlClasses } from "../components/FilterBar";
import { filterTriggerClasses } from "../components/FilterDropdown";
import {
  MultiSelectFilter,
  type MultiSelectValue,
} from "../components/MultiSelectFilter";
import { Drawer, DrawerContent, DrawerTitle } from "../components/ui/drawer";
import { useSidePanelVariant } from "../components/useSidePanelVariant";
import {
  SEARCH_SHORTCUT_ARIA_KEYSHORTCUTS,
  SearchShortcutHint,
} from "../searchShortcut";
import {
  couponStatusDotClass,
  couponStatusOptions,
  couponTypeOptions,
} from "./couponHelpers";
import { CouponSortFilter } from "./CouponSortFilter";
import {
  couponFiltersInUse,
  DEFAULT_COUPON_FILTERS,
  NO_SELECTION,
  type CouponFilters,
} from "./useCouponsFilter";

const statusGroups = [
  {
    id: "status",
    options: couponStatusOptions.map(([id, label]) => ({
      id,
      label,
      leading: (
        <span
          aria-hidden="true"
          className={`size-2 shrink-0 rounded-full ${couponStatusDotClass[id]}`}
        />
      ),
    })),
  },
];
const typeGroups = [
  {
    id: "type",
    options: couponTypeOptions.map(([id, label]) => ({ id, label })),
  },
];

/** "All statuses", "Active", "2 statuses", "All except Active". */
function selectionLabel(
  { selected, mode }: MultiSelectValue,
  options: readonly (readonly [string, string])[],
  noun: string,
) {
  if (selected.length === 0) return `All ${noun}`;
  const chosen =
    selected.length === 1
      ? options.find(([id]) => id === selected[0])![1]
      : `${selected.length} ${noun}`;
  return mode === "exclude" ? `All except ${chosen}` : chosen;
}

/** On a phone each filter is a line of the window: its name, its choice, ›. */
const lineClass =
  "h-14! w-full rounded-none! border-0! border-b! border-[color-mix(in_srgb,var(--text)_8%,transparent)]! bg-transparent! px-4! text-sm! hover:bg-(--hover)! focus-visible:-outline-offset-2! [&>span:last-of-type]:ml-auto [&>span:last-of-type]:font-medium [&>span:last-of-type]:text-(--muted) [&>svg]:ml-0! [&>svg]:-rotate-90 last:border-b-0!";
const lineName = (name: string) => (
  <span className="shrink-0 font-semibold">{name}</span>
);

const narrowButton =
  "min-w-29 max-w-56 text-sm! font-medium! @min-[60rem]/coupons:min-w-34";

function CouponFilterControls({
  filters,
  onChange,
  asLines = false,
}: {
  filters: CouponFilters;
  onChange: (filters: CouponFilters) => void;
  asLines?: boolean;
}) {
  return (
    <>
      <MultiSelectFilter
        name="Status"
        buttonLabel={selectionLabel(
          filters.status,
          couponStatusOptions,
          "statuses",
        )}
        buttonLeading={asLines ? lineName("Status") : undefined}
        noun="statuses"
        groups={statusGroups}
        value={filters.status}
        defaultValue={NO_SELECTION}
        onChange={(status) => onChange({ ...filters, status })}
        triggerClassName={
          asLines
            ? lineClass
            : "min-w-33 max-w-56 text-sm! font-medium! @min-[60rem]/coupons:min-w-37.5"
        }
      />
      <MultiSelectFilter
        name="Type"
        buttonLabel={selectionLabel(filters.type, couponTypeOptions, "types")}
        buttonLeading={asLines ? lineName("Type") : undefined}
        noun="types"
        groups={typeGroups}
        value={filters.type}
        defaultValue={NO_SELECTION}
        onChange={(type) => onChange({ ...filters, type })}
        triggerClassName={asLines ? lineClass : narrowButton}
      />
      <CouponSortFilter
        value={filters}
        onChange={(sort) => onChange({ ...filters, ...sort })}
        buttonLeading={asLines ? lineName("Sort by") : undefined}
        triggerClassName={asLines ? lineClass : narrowButton}
        contentClassName="w-[22rem]"
      />
    </>
  );
}

/** The phone's one filter button and the window it opens. */
function CouponFilterWindow({
  filters,
  onChange,
  matchingCount,
  totalCount,
}: {
  filters: CouponFilters;
  onChange: (filters: CouponFilters) => void;
  matchingCount?: number;
  totalCount?: number;
}) {
  const [open, setOpen] = useState(false);
  const inUse = couponFiltersInUse(filters);

  // A tap outside puts everything away. The tap itself closes (and applies)
  // the menu on top; the window under it follows once that has happened.
  useEffect(() => {
    if (!open) return undefined;
    let timer = 0;
    const closeFromOutside = (event: MouseEvent) => {
      if (
        event.target instanceof Element &&
        event.target.closest("[data-slot=drawer-popup]")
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
    <>
      <button
        type="button"
        aria-label={inUse > 0 ? `Filters, ${inUse} in use` : "Filters"}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-open={open ? "" : undefined}
        onClick={() => setOpen(true)}
        className={`${filterTriggerClasses} relative w-11 shrink-0 justify-center px-0!`}
      >
        <Funnel size={19} aria-hidden="true" />
        {inUse > 0 ? (
          <span
            aria-hidden="true"
            className="absolute -top-1.5 -right-1.5 grid size-5 place-items-center rounded-full bg-(--accent) text-[0.6875rem] font-bold text-(--on-accent)"
          >
            {inUse}
          </span>
        ) : null}
      </button>
      <Drawer open={open} onOpenChange={setOpen} showSwipeHandle>
        <DrawerContent aria-label="Filter coupons" className="bg-(--surface)">
          <DrawerTitle className="sr-only">Filter coupons</DrawerTitle>
          <div className="flex min-h-0 flex-1 flex-col pb-(--app-inset-bottom)">
            <p
              aria-live="polite"
              className="m-0 min-h-10 border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)] px-4 py-3 text-xs text-(--muted)"
            >
              {matchingCount === undefined || totalCount === undefined
                ? null
                : matchingCount === totalCount
                  ? `Showing all ${totalCount} coupons`
                  : `Showing ${matchingCount} of ${totalCount} coupons`}
            </p>
            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
              <CouponFilterControls
                filters={filters}
                onChange={onChange}
                asLines
              />
            </div>
            <div className="flex items-center gap-2 border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] px-4 py-3">
              <span
                className="mr-auto text-xs text-(--muted)"
                aria-live="polite"
              >
                {inUse} of 3 in use
              </span>
              <button
                type="button"
                onClick={() => onChange(DEFAULT_COUPON_FILTERS)}
                className="h-9 rounded-lg px-3 text-sm font-semibold text-(--accent-ink,var(--accent)) hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-(--accent)"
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
          </div>
        </DrawerContent>
      </Drawer>
    </>
  );
}

export function CouponFiltersBar({
  searchQuery,
  onSearchChange,
  ...filterProps
}: {
  searchQuery: string;
  onSearchChange: (query: string) => void;
  filters: CouponFilters;
  onChange: (filters: CouponFilters) => void;
  /** How many coupons match, and how many there are. */
  matchingCount?: number;
  totalCount?: number;
}) {
  const phone = useSidePanelVariant() === "phone";
  return (
    <FilterBar>
      <div className="flex items-center gap-2.5 min-[781px]:flex-wrap min-[781px]:gap-3">
        <label
          className={`${filterControlClasses} min-w-0 flex-1 cursor-text gap-2.5 min-[781px]:min-w-56`}
        >
          <MagnifyingGlass
            size={17}
            className="shrink-0 text-(--muted)"
            aria-hidden="true"
          />
          <input
            id="coupons-search-input"
            type="text"
            value={searchQuery}
            maxLength={200}
            onChange={(event) => onSearchChange(event.target.value)}
            placeholder="Search coupons"
            aria-label="Search coupons"
            aria-keyshortcuts={SEARCH_SHORTCUT_ARIA_KEYSHORTCUTS}
            data-search-shortcut-target
            className="w-full min-w-0 border-0 bg-transparent p-0 text-base! text-(--text) outline-none placeholder:text-(--muted) min-[781px]:text-sm!"
          />
          {phone ? null : <SearchShortcutHint />}
          {searchQuery ? (
            <button
              type="button"
              onClick={() => onSearchChange("")}
              aria-label="Clear search"
              className="relative cursor-pointer text-(--muted) after:absolute after:-inset-3 hover:text-(--text)"
            >
              <X size={14} />
            </button>
          ) : null}
        </label>
        {phone ? (
          <CouponFilterWindow {...filterProps} />
        ) : (
          <CouponFilterControls {...filterProps} />
        )}
      </div>
    </FilterBar>
  );
}
