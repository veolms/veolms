import { FunnelSimpleIcon as FunnelSimple } from "@phosphor-icons/react/FunnelSimple";
import { XIcon as X } from "@phosphor-icons/react/X";
import { useState, type ReactNode } from "react";

import { ThemedSelect, type ThemedSelectOption } from "../ThemedSelect";
import { Button } from "./Button";
import {
  FilterBar,
  filterControlClasses,
  filterSelectTriggerClasses,
} from "./FilterBar";
import { SearchField } from "./SearchField";
import { Drawer, DrawerContent, DrawerTitle } from "./ui/drawer";
import { useSidePanelVariant } from "./useSidePanelVariant";

/** One filter: a drop-down of which one choice counts at a time. */
export interface ChoiceFilter {
  id: string;
  /** What it filters by ("Status"); the button says so until one is chosen. */
  name: string;
  value: string;
  /** The choice that is there from the start; choosing another one is a filter. */
  initial: string;
  options: readonly ThemedSelectOption<string>[];
  onChange: (value: string) => void;
  /** The list hides something from the start (only open tasks): say what. */
  showInitial?: boolean;
  /** Many choices: a search box in the drop-down. */
  searchable?: boolean;
  searchPlaceholder?: string;
  onOpen?: () => void;
  onClose?: () => void;
}

/** A filter with a control of its own (several courses, dates). */
export interface CustomFilter {
  id: string;
  name: string;
  control: ReactNode;
  /** What is chosen, in words; left out while it filters nothing. */
  picked?: string;
  onClear: () => void;
}

export type ListFilter = ChoiceFilter | CustomFilter;

export interface ListFiltersProps {
  search?: {
    id?: string;
    value: string;
    onChange: (value: string) => void;
    placeholder: string;
    label: string;
    maxLength?: number;
  };
  filters: readonly ListFilter[];
  sort?: {
    id?: string;
    value: string;
    options: readonly ThemedSelectOption<string>[];
    onChange: (value: string) => void;
  };
  /** How many the list has now ("28 orders"). */
  count?: string;
  /** Clears them in one go, where one after the other cannot work. */
  onClearAll?: () => void;
  className?: string;
}

const optionLabel = (filter: ChoiceFilter, value: string) =>
  filter.options.find(([option]) => option === value)?.[1] ?? value;

/** What a filter was set to, in words; undefined while it filters nothing. */
function pickedLabel(filter: ListFilter): string | undefined {
  if ("control" in filter) return filter.picked;
  return filter.value === filter.initial
    ? undefined
    : optionLabel(filter, filter.value);
}

const clearFilter = (filter: ListFilter) =>
  "control" in filter ? filter.onClear() : filter.onChange(filter.initial);

/** The tint of a control that filters something now. */
export const pickedControlClasses =
  "bg-[color-mix(in_srgb,var(--accent)_14%,var(--surface))]!";

/** A choice in the phone's sheet, when there are few enough to show them all. */
const sheetChoiceClasses =
  "inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl bg-(--surface-strong) px-3.5 text-sm font-semibold text-(--text-secondary) has-checked:bg-[color-mix(in_srgb,var(--accent)_16%,var(--surface))] has-checked:text-(--text) has-checked:shadow-[inset_0_0_0_1px_var(--accent)] has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-(--accent)";
const SHEET_CHOICES = 8;

function SheetChoices({
  name,
  value,
  options,
  onChange,
}: Pick<ChoiceFilter, "name" | "value" | "options" | "onChange">) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map(([option, label, extra]) => (
        <label key={option} className={sheetChoiceClasses}>
          <input
            type="radio"
            name={`sheet-${name}`}
            checked={option === value}
            onChange={() => onChange(option)}
            className="sr-only"
          />
          {extra?.flag}
          {extra?.label ?? label}
        </label>
      ))}
    </div>
  );
}

function ChoiceSelect({
  filter,
  text,
  className,
}: {
  filter: ChoiceFilter;
  text?: string;
  className: string;
}) {
  return (
    <div className={`${filterControlClasses} ${className}`}>
      <ThemedSelect
        id={filter.id}
        value={filter.value}
        onValueChange={filter.onChange}
        options={filter.options}
        ariaLabel={filter.name}
        triggerText={text}
        searchable={filter.searchable}
        searchPlaceholder={filter.searchPlaceholder}
        defaultLimit={filter.searchable ? 8 : undefined}
        onOpen={filter.onOpen}
        onClose={filter.onClose}
        triggerClassName={`${filterSelectTriggerClasses} w-full gap-2`}
      />
    </div>
  );
}

/**
 * The filters above every list: search, then a drop-down for each filter,
 * always in view. What was chosen shows under the row, and one press takes
 * it away. A phone has the search and one Filter button, which opens them
 * all in a sheet from the bottom.
 */
export function ListFilters({
  search,
  filters,
  sort,
  count,
  onClearAll,
  className = "",
}: ListFiltersProps) {
  const phone = useSidePanelVariant() === "phone";
  const [sheetOpen, setSheetOpen] = useState(false);

  const picked = filters.flatMap((filter) => {
    const label = pickedLabel(filter);
    return label === undefined ? [] : [{ filter, label }];
  });
  const clearAll =
    onClearAll ?? (() => picked.forEach(({ filter }) => clearFilter(filter)));

  return (
    <FilterBar className={`gap-3 ${className}`}>
      <div className="flex flex-wrap items-center gap-2.5">
        {search ? (
          <SearchField
            {...search}
            shortcut={!phone}
            className={phone ? "" : "min-w-64"}
          />
        ) : null}
        {phone ? (
          <button
            type="button"
            aria-haspopup="dialog"
            aria-expanded={sheetOpen}
            onClick={() => setSheetOpen(true)}
            className={`${filterControlClasses} cursor-pointer gap-2 text-sm font-semibold text-(--text) ${picked.length > 0 ? pickedControlClasses : ""}`}
          >
            <FunnelSimple size={17} weight="bold" aria-hidden="true" />
            Filter
            {picked.length > 0 ? (
              <span className="grid h-5 min-w-5 place-items-center rounded-full bg-(--accent) px-1.5 text-[0.6875rem] font-bold text-(--on-accent) tabular-nums">
                {picked.length}
                <span className="sr-only"> chosen</span>
              </span>
            ) : null}
          </button>
        ) : (
          <>
            {filters.map((filter) => {
              if ("control" in filter)
                return <div key={filter.id}>{filter.control}</div>;
              const label = pickedLabel(filter);
              const shown =
                label ??
                (filter.showInitial
                  ? optionLabel(filter, filter.initial)
                  : undefined);
              return (
                <ChoiceSelect
                  key={filter.id}
                  filter={filter}
                  text={shown ? `${filter.name}: ${shown}` : filter.name}
                  className={`max-w-64 ${label ? pickedControlClasses : ""}`}
                />
              );
            })}
            {sort ? (
              <ChoiceSelect
                filter={{
                  id: sort.id ?? "list-sort",
                  name: "Sort",
                  initial: sort.value,
                  ...sort,
                }}
                className="max-w-56"
              />
            ) : null}
          </>
        )}
      </div>

      {picked.length > 0 || count ? (
        <div className="flex min-h-8 flex-wrap items-center gap-2">
          {picked.map(({ filter, label }) => (
            <button
              key={filter.id}
              type="button"
              onClick={() => clearFilter(filter)}
              aria-label={`Remove filter ${filter.name}: ${label}`}
              className="tap-area relative inline-flex h-8 max-w-full cursor-pointer items-center gap-1.5 rounded-lg bg-[color-mix(in_srgb,var(--accent)_14%,var(--surface))] px-2.5 text-[0.8125rem] font-semibold text-(--text) transition-colors hover:bg-[color-mix(in_srgb,var(--accent)_24%,var(--surface))]"
            >
              <span className="truncate">{label}</span>
              <X
                size={12}
                weight="bold"
                aria-hidden="true"
                className="shrink-0 text-(--muted)"
              />
            </button>
          ))}
          {picked.length > 0 ? (
            <button
              type="button"
              onClick={clearAll}
              className="tap-area relative h-8 cursor-pointer px-1.5 text-[0.8125rem] font-semibold text-(--accent-ink,var(--accent)) hover:underline"
            >
              Clear all
            </button>
          ) : null}
          {count ? (
            <p
              className="m-0 ml-auto text-sm text-(--muted) tabular-nums"
              aria-live="polite"
            >
              {count}
            </p>
          ) : null}
        </div>
      ) : null}

      {phone ? (
        <Drawer open={sheetOpen} onOpenChange={setSheetOpen} showSwipeHandle>
          <DrawerContent
            aria-label="Filter"
            className="bg-(--surface) data-[swipe-axis=y]:[--drawer-content-max-height:calc(100dvh-2.5rem)]"
          >
            <div className="flex items-center justify-between px-4 pb-2">
              <DrawerTitle className="m-0 text-lg font-bold text-(--text)">
                Filter
              </DrawerTitle>
              <button
                type="button"
                onClick={clearAll}
                disabled={picked.length === 0}
                className="h-11 cursor-pointer px-2 text-sm font-semibold text-(--accent-ink,var(--accent)) disabled:cursor-default disabled:text-(--muted)"
              >
                Clear
              </button>
            </div>
            <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto overscroll-contain px-4 pb-4">
              {filters.map((filter) => (
                <fieldset key={filter.id} className="m-0 min-w-0 border-0 p-0">
                  <legend className="mb-2 p-0 text-sm font-bold text-(--text)">
                    {filter.name}
                  </legend>
                  {"control" in filter ? (
                    filter.control
                  ) : filter.searchable ||
                    filter.options.length > SHEET_CHOICES ? (
                    <ChoiceSelect filter={filter} className="w-full" />
                  ) : (
                    <SheetChoices {...filter} />
                  )}
                </fieldset>
              ))}
              {sort ? (
                <fieldset className="m-0 min-w-0 border-0 p-0">
                  <legend className="mb-2 p-0 text-sm font-bold text-(--text)">
                    Sort
                  </legend>
                  <SheetChoices name="Sort" {...sort} />
                </fieldset>
              ) : null}
            </div>
            <div className="border-t border-(--border) px-4 pt-3 pb-[calc(0.75rem+var(--app-inset-bottom,0px))]">
              <Button
                className="w-full justify-center"
                onClick={() => setSheetOpen(false)}
              >
                {count ? `Show ${count}` : "Show the list"}
              </Button>
            </div>
          </DrawerContent>
        </Drawer>
      ) : null}
    </FilterBar>
  );
}
