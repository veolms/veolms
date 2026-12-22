import { useState } from "react";
import {
  QUICK_RANGES,
  dateRangeLabel,
  dateRangeText,
  formatDayRange,
  resolveDateRange,
  type DateRangeKey,
} from "../ordersDateRange";
import { FilterDropdown } from "../../components/FilterDropdown";
import { RangeCalendar } from "./RangeCalendar";

export interface DateRangeControlProps {
  range: DateRangeKey;
  customFrom: Date | null;
  customTo: Date | null;
  onRangeChange: (range: Exclude<DateRangeKey, "custom">) => void;
  onCustomRange: (from: Date, to: Date) => void;
  triggerClassName?: string;
}

/** The dates the list covers: a quick range in one press, or any days picked. */
export function DateRangeControl({
  range,
  customFrom,
  customTo,
  onRangeChange,
  onCustomRange,
  triggerClassName,
}: DateRangeControlProps) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<{ from: Date | null; to: Date | null }>({
    from: null,
    to: null,
  });
  const today = new Date();

  const openChange = (next: boolean) => {
    if (next) {
      const current = resolveDateRange(range, today, {
        from: customFrom,
        to: customTo,
      });
      setDraft(range === "custom" ? current : { from: null, to: null });
    }
    setOpen(next);
  };

  const label = dateRangeText(range, customFrom, customTo);

  return (
    <FilterDropdown
      open={open}
      onOpenChange={openChange}
      label={`Date range: ${label}`}
      align="end"
      triggerClassName={triggerClassName}
      contentClassName="w-[min(36rem,calc(100vw-1rem))]"
      trigger={<span className="truncate">Date: {label}</span>}
    >
      <div className="flex flex-col sm:flex-row">
        <div className="border-b border-(--border) p-3 sm:w-44 sm:shrink-0 sm:border-r sm:border-b-0">
          <p className="m-0 mb-1 px-2 text-[0.6875rem] font-bold tracking-wider text-(--muted) uppercase">
            Quick ranges
          </p>
          <div className="flex flex-wrap gap-1 sm:flex-col">
            {QUICK_RANGES.map((quick) => (
              <button
                key={quick}
                type="button"
                aria-pressed={range === quick}
                onClick={() => {
                  onRangeChange(quick);
                  setOpen(false);
                }}
                className={`rounded-lg px-2.5 py-2 text-left text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-(--accent) ${range === quick ? "bg-[color-mix(in_srgb,var(--accent)_16%,transparent)] text-(--accent-ink,var(--accent))" : "text-(--text) hover:bg-(--hover)"}`}
              >
                {dateRangeLabel(quick)}
              </button>
            ))}
          </div>
        </div>
        <div className="min-w-0 flex-1">
          <RangeCalendar
            from={draft.from}
            to={draft.to}
            today={today}
            onPick={(from, to) => setDraft({ from, to })}
          />
          <div className="flex items-center gap-3 border-t border-(--border) px-4 py-3">
            <span
              className="mr-auto truncate text-xs text-(--muted)"
              aria-live="polite"
            >
              {draft.from
                ? formatDayRange(draft.from, draft.to ?? draft.from)
                : "Pick a start date"}
            </span>
            <button
              type="button"
              disabled={!draft.from}
              onClick={() => {
                if (!draft.from) return;
                onCustomRange(draft.from, draft.to ?? draft.from);
                setOpen(false);
              }}
              className="h-9 rounded-lg bg-(--accent) px-4 text-sm font-bold text-(--on-accent) hover:opacity-90 disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)"
            >
              Apply
            </button>
          </div>
        </div>
      </div>
    </FilterDropdown>
  );
}
