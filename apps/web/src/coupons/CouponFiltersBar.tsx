import { useEffect, useState, type Ref } from "react";
import type { Icon } from "@phosphor-icons/react";
import { ArrowsDownUpIcon as ArrowsDownUp } from "@phosphor-icons/react/ArrowsDownUp";
import { CircleHalfIcon as CircleHalf } from "@phosphor-icons/react/CircleHalf";
import { CurrencyInrIcon as CurrencyInr } from "@phosphor-icons/react/CurrencyInr";
import { FunnelIcon as Funnel } from "@phosphor-icons/react/Funnel";
import { MagnifyingGlassIcon as MagnifyingGlass } from "@phosphor-icons/react/MagnifyingGlass";
import { PercentIcon as Percent } from "@phosphor-icons/react/Percent";
import { TagIcon as Tag } from "@phosphor-icons/react/Tag";
import { XIcon as X } from "@phosphor-icons/react/X";

import { FilterBar, filterControlClasses } from "../components/FilterBar";
import { FilterDropdown } from "../components/FilterDropdown";
import {
  MultiSelectFilter,
  type MultiSelectValue,
} from "../components/MultiSelectFilter";
import { useSidePanelVariant } from "../components/useSidePanelVariant";
import { focusAfterClear } from "../lib/focusAfterClear";
import {
  SEARCH_SHORTCUT_ARIA_KEYSHORTCUTS,
  SearchShortcutHint,
} from "../searchShortcut";
import { couponStatusOptions, couponTypeOptions } from "./couponHelpers";
import { CouponStatusIcon } from "./CouponStatusIcon";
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
      leading: <CouponStatusIcon status={id} />,
    })),
  },
];
const typeGroups = [
  {
    id: "type",
    options: couponTypeOptions.map(([id, label]) => {
      const TypeIcon = id === "percentage" ? Percent : CurrencyInr;
      return {
        id,
        label,
        leading: (
          <TypeIcon
            size={17}
            aria-hidden="true"
            className="shrink-0 text-(--muted)"
          />
        ),
      };
    }),
  },
];

/** "Active", "2 statuses", "Except Active"; nothing when nothing is chosen. */
function selectionLabel(
  { selected, mode }: MultiSelectValue,
  options: readonly (readonly [string, string])[],
  noun: string,
) {
  if (selected.length === 0) return "";
  const chosen =
    selected.length === 1
      ? options.find(([id]) => id === selected[0])![1]
      : `${selected.length} ${noun}`;
  return mode === "exclude" ? `Except ${chosen}` : chosen;
}

/** In a narrow list each filter is a line of the window: its name, its choice, ›. */
const lineClass =
  "h-14! w-full rounded-none! border-0! border-b! border-[color-mix(in_srgb,var(--text)_8%,transparent)]! bg-transparent! px-4! text-sm! hover:bg-(--hover)! focus-visible:-outline-offset-2! [&>span:last-of-type]:ml-auto [&>span:last-of-type]:font-medium [&>span:last-of-type]:text-(--muted) [&>svg:last-child]:ml-0! [&>svg:last-child]:-rotate-90";
/**
 * The same width whatever is chosen, so nothing moves; a long choice ends in
 * dots. It looks like the search box beside it.
 */
const rowButton =
  "w-34.5 text-sm! font-medium! not-data-open:border-[color-mix(in_srgb,var(--accent)_20%,transparent)]! not-data-open:not-hover:bg-[color-mix(in_srgb,var(--surface-strong)_72%,var(--canvas))]! @min-[1000px]/coupons:w-43.5 [&>svg:last-child]:hidden";

const lead = (FilterIcon: Icon, name?: string) => (
  <>
    <FilterIcon
      size={17}
      aria-hidden="true"
      className="shrink-0 text-(--muted)"
    />
    {name ? <span className="shrink-0 font-semibold">{name}</span> : null}
  </>
);

function CouponFilterControls({
  filters,
  onChange,
  asLines = false,
}: {
  filters: CouponFilters;
  onChange: (filters: CouponFilters) => void;
  asLines?: boolean;
}) {
  const status = selectionLabel(
    filters.status,
    couponStatusOptions,
    "statuses",
  );
  const type = selectionLabel(filters.type, couponTypeOptions, "types");
  const triggerClassName = asLines ? lineClass : rowButton;
  return (
    <>
      {/* The box around it only holds the whole choice for the pointer. */}
      <span title={status || undefined} className="contents">
        <MultiSelectFilter
          name="Status"
          buttonLabel={status || (asLines ? "" : "Status")}
          buttonLeading={lead(CircleHalf, asLines ? "Status" : undefined)}
          noun="statuses"
          groups={statusGroups}
          value={filters.status}
          defaultValue={NO_SELECTION}
          onChange={(next) => onChange({ ...filters, status: next })}
          triggerClassName={triggerClassName}
        />
      </span>
      <span title={type || undefined} className="contents">
        <MultiSelectFilter
          name="Type"
          buttonLabel={type || (asLines ? "" : "Types")}
          buttonLeading={lead(Tag, asLines ? "Types" : undefined)}
          noun="types"
          groups={typeGroups}
          value={filters.type}
          defaultValue={NO_SELECTION}
          onChange={(next) => onChange({ ...filters, type: next })}
          triggerClassName={triggerClassName}
        />
      </span>
      <CouponSortFilter
        value={filters}
        onChange={(sort) => onChange({ ...filters, ...sort })}
        buttonLeading={lead(ArrowsDownUp, asLines ? "Sort by" : undefined)}
        triggerClassName={triggerClassName}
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
        {matchingCount === undefined || totalCount === undefined
          ? null
          : matchingCount === totalCount
            ? `Showing all ${totalCount} coupons`
            : `Showing ${matchingCount} of ${totalCount} coupons`}
      </p>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <CouponFilterControls filters={filters} onChange={onChange} asLines />
      </div>
      <div className="flex items-center gap-2 px-4 py-3">
        <span className="mr-auto text-xs text-(--muted)" aria-live="polite">
          {inUse} of 3 in use
        </span>
        <button
          type="button"
          onClick={() => onChange(DEFAULT_COUPON_FILTERS)}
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
            <SearchShortcutHint className="group-data-compact/coupons:hidden @max-[730px]/coupons:hidden" />
          )}
          {searchQuery ? (
            <button
              type="button"
              onClick={() => {
                onSearchChange("");
                focusAfterClear("coupons-search-input");
              }}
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
