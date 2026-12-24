import { useId, useState } from "react";
import type { CouponSort } from "@veolms/contracts";

import { CheckboxIndicator } from "../components/Checkbox";
import { FilterDropdown } from "../components/FilterDropdown";
import { couponSortOptions } from "./couponHelpers";
import type { CouponFilters } from "./useCouponsFilter";

type SortChoice = Pick<CouponFilters, "sortBy" | "reverse">;
const DEFAULT_SORT: SortChoice = { sortBy: "newest", reverse: false };

/**
 * The sort, in the same menu as the filters beside it (`MultiSelectFilter`):
 * a switch, ticks, Reset and Done, applied when the menu closes. One order
 * holds at a time, so the tick moves and cannot be taken away, and the
 * switch turns the order round.
 */
export function CouponSortFilter({
  value,
  onChange,
  buttonLeading,
  triggerClassName,
  contentClassName,
}: {
  value: SortChoice;
  onChange: (value: SortChoice) => void;
  buttonLeading?: React.ReactNode;
  triggerClassName?: string;
  contentClassName?: string;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  const id = useId();

  const openChange = (next: boolean) => {
    if (next) setDraft(value);
    else if (draft.sortBy !== value.sortBy || draft.reverse !== value.reverse)
      onChange(draft);
    setOpen(next);
  };

  const [, name, reversedName] = couponSortOptions.find(
    ([sort]) => sort === value.sortBy,
  )!;
  const buttonLabel = value.reverse ? reversedName : name;
  const toggleReverse = () => setDraft({ ...draft, reverse: !draft.reverse });

  return (
    <FilterDropdown
      open={open}
      onOpenChange={openChange}
      label={`Sort by: ${buttonLabel}`}
      trigger={
        <>
          {buttonLeading}
          <span title={buttonLabel} className="truncate">
            {buttonLabel}
          </span>
        </>
      }
      triggerClassName={triggerClassName}
      contentClassName={contentClassName}
      align="end"
    >
      <div className="flex items-center justify-between gap-3 border-b border-(--border) px-4 py-3">
        <label htmlFor={id} className="text-xs text-(--muted)">
          {draft.reverse
            ? "Showing the selected order, reversed"
            : "Showing the selected order"}
        </label>
        <span className="flex items-center gap-2">
          <span
            className="text-xs font-semibold text-(--text)"
            aria-hidden="true"
          >
            Reverse
          </span>
          <button
            id={id}
            type="button"
            role="switch"
            aria-checked={draft.reverse}
            aria-label="Reverse the order"
            onClick={toggleReverse}
            className={`relative h-5 w-9 shrink-0 rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) ${draft.reverse ? "bg-(--accent)" : "bg-[color-mix(in_srgb,var(--text)_22%,transparent)]"}`}
          >
            <span
              className={`absolute top-0.5 left-0.5 size-4 rounded-full shadow transition-transform ${draft.reverse ? "translate-x-4 bg-(--on-accent)" : "bg-white"}`}
            />
          </button>
        </span>
      </div>

      <div
        role="radiogroup"
        aria-label="Sort coupons by"
        className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain py-1"
      >
        {couponSortOptions.map(([sort, label]) => (
          <label
            key={sort}
            className="relative flex min-h-11 min-w-0 cursor-pointer items-center gap-3 px-4 py-1.5 transition-colors hover:bg-(--hover) has-focus-visible:bg-(--hover)"
          >
            <input
              type="radio"
              name={`${id}-sort`}
              checked={draft.sortBy === sort}
              onChange={() =>
                setDraft({ ...draft, sortBy: sort satisfies CouponSort })
              }
              className="sr-only"
            />
            <CheckboxIndicator checked={draft.sortBy === sort} />
            <span className="min-w-0 flex-1 truncate text-sm font-medium text-(--text)">
              {label}
            </span>
          </label>
        ))}
      </div>

      <div className="flex items-center gap-2 border-t border-(--border) px-4 py-3">
        <span className="mr-auto text-xs text-(--muted)">
          1 of {couponSortOptions.length} selected
        </span>
        <button
          type="button"
          onClick={() => setDraft(DEFAULT_SORT)}
          className="h-9 rounded-lg px-3 text-sm font-semibold text-(--accent-ink,var(--accent)) hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-(--accent)"
        >
          Reset
        </button>
        <button
          type="button"
          onClick={() => openChange(false)}
          className="h-9 rounded-lg bg-(--accent) px-4 text-sm font-bold text-(--on-accent) hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)"
        >
          Done
        </button>
      </div>
    </FilterDropdown>
  );
}
