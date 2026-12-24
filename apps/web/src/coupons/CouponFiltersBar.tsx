import { useEffect, useState, type Ref } from "react";
import { FunnelIcon as Funnel } from "@phosphor-icons/react/Funnel";
import { MagnifyingGlassIcon as MagnifyingGlass } from "@phosphor-icons/react/MagnifyingGlass";
import { XIcon as X } from "@phosphor-icons/react/X";

import { FilterBar, filterControlClasses } from "../components/FilterBar";
import { FilterDropdown } from "../components/FilterDropdown";
import {
  MultiSelectFilter,
  type MultiSelectValue,
} from "../components/MultiSelectFilter";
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

/** "All statuses", "Active", "2 statuses", "Except Active". */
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
  return mode === "exclude" ? `Except ${chosen}` : chosen;
}

/** In a narrow list each filter is a line of the window: its name, its choice, ›. */
const lineClass =
  "h-14! w-full rounded-none! border-0! border-b! border-[color-mix(in_srgb,var(--text)_8%,transparent)]! bg-transparent! px-4! text-sm! hover:bg-(--hover)! focus-visible:-outline-offset-2! [&>span:last-of-type]:ml-auto [&>span:last-of-type]:font-medium [&>span:last-of-type]:text-(--muted) [&>svg]:ml-0! [&>svg]:-rotate-90 last:border-b-0!";
const lineName = (name: string) => (
  <span className="shrink-0 font-semibold">{name}</span>
);

/**
 * All in one row from the list's 700px up. As wide as the longest choice, so
 * no word is cut and nothing moves on a choice.
 */
const rowButton =
  "w-50 text-sm! font-medium! @max-[860px]/coupons:w-41 @max-[860px]/coupons:px-2.5! @max-[860px]/coupons:[&>svg]:hidden";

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
        triggerClassName={asLines ? lineClass : rowButton}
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
        triggerClassName={asLines ? lineClass : rowButton}
      />
      <CouponSortFilter
        value={filters}
        onChange={(sort) => onChange({ ...filters, ...sort })}
        buttonLeading={asLines ? lineName("Sort by") : undefined}
        triggerClassName={asLines ? lineClass : rowButton}
        contentClassName="w-[22rem]"
      />
    </>
  );
}

/** The one filter button of a narrow list and the window it opens. */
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
      triggerClassName="relative w-11 shrink-0 justify-center px-0!"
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
        {matchingCount === undefined || totalCount === undefined
          ? null
          : matchingCount === totalCount
            ? `Showing all ${totalCount} coupons`
            : `Showing ${matchingCount} of ${totalCount} coupons`}
      </p>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <CouponFilterControls filters={filters} onChange={onChange} asLines />
      </div>
      <div className="flex items-center gap-2 border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] px-4 py-3">
        <span className="mr-auto text-xs text-(--muted)" aria-live="polite">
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
    </FilterDropdown>
  );
}

export function CouponFiltersBar({
  ref,
  compact,
  searchQuery,
  onSearchChange,
  ...filterProps
}: {
  ref: Ref<HTMLDivElement>;
  /** One filter button beside the search, as on a phone. */
  compact: boolean;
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
    <FilterBar ref={ref}>
      <div className="flex items-center gap-2.5">
        <label
          className={`${filterControlClasses} min-w-0 flex-1 cursor-text gap-2.5`}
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
          {phone ? null : (
            <span className="group-data-wide/coupons:@max-[860px]/coupons:hidden">
              <SearchShortcutHint />
            </span>
          )}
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
        {compact ? (
          <CouponFilterWindow {...filterProps} />
        ) : (
          <CouponFilterControls {...filterProps} />
        )}
      </div>
    </FilterBar>
  );
}
