import type { Icon } from "@phosphor-icons/react";

import { cn } from "../lib/utils";

/**
 * The tabs in a staff page's header (the look the Marketing page has):
 * a sunken track with the chosen tab raised on it.
 */
export function PageTabs<Value extends string>({
  label,
  value,
  tabs,
  onChange,
  className,
}: {
  className?: string;
  label: string;
  value: Value;
  tabs: ReadonlyArray<{
    value: Value;
    label: string;
    Icon?: Icon;
    /** A number after the label, as the Coupons tabs show. */
    count?: number;
  }>;
  onChange: (value: Value) => void;
}) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className={cn(
        "no-scrollbar flex w-fit max-w-full items-center gap-1 overflow-x-auto rounded-[12px] border border-[color-mix(in_srgb,var(--text)_8%,transparent)] bg-[color-mix(in_srgb,var(--canvas)_80%,var(--surface))] p-1 shadow-[inset_0_1px_2px_color-mix(in_srgb,black_10%,transparent)]",
        className,
      )}
    >
      {tabs.map((tab) => (
        <button
          key={tab.value}
          type="button"
          role="tab"
          aria-selected={value === tab.value}
          onClick={() => onChange(tab.value)}
          className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-[8px] border-none px-3.5 py-1.5 text-[13px] font-semibold transition-all ${
            value === tab.value
              ? "bg-(--card-surface,var(--surface)) text-(--text) shadow-(--card-compact-shadow)"
              : "bg-transparent text-(--muted) hover:text-(--text)"
          }`}
        >
          {tab.Icon ? <tab.Icon size={15} /> : null}
          {tab.label}
          {tab.count === undefined ? null : (
            <span className="text-[0.68rem] opacity-70">{tab.count}</span>
          )}
        </button>
      ))}
    </div>
  );
}
