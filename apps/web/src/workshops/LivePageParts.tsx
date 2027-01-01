import type { ReactNode } from "react";
import type { Icon } from "@phosphor-icons/react";
import { ChalkboardTeacherIcon as ChalkboardTeacher } from "@phosphor-icons/react/ChalkboardTeacher";
import { MagnifyingGlassIcon as MagnifyingGlass } from "@phosphor-icons/react/MagnifyingGlass";
import { UsersThreeIcon as UsersThree } from "@phosphor-icons/react/UsersThree";
import { XIcon as X } from "@phosphor-icons/react/X";
import { usePageSearchShortcut } from "../hooks/usePageSearchShortcut";
import {
  SEARCH_SHORTCUT_ARIA_KEYSHORTCUTS,
  SearchShortcutHint,
} from "../searchShortcut";
import { inputClass } from "./workshopHelpers";

/**
 * The Live pages (meetings and workshops) in the app's own layout: the
 * full-width page, the header every list page has (Coupons, Orders), and
 * the segmented tabs the lists use.
 */
export const LIVE_PAGE_CLASS =
  "mx-auto grid w-full max-w-[1800px] grid-cols-[minmax(0,1fr)] gap-6";

/** Meetings and workshops: the two halves of the Live page. */
export type LiveKind = "meetings" | "workshops";

export function LivePageHeader({
  id,
  title,
  description,
  actions,
}: {
  id: string;
  title: string;
  description: string;
  actions?: ReactNode;
}) {
  return (
    <header className="flex flex-col gap-3.5 border-b border-(--border) pt-2 pb-4.5 sm:gap-5 sm:pt-0 sm:pb-7 lg:flex-row lg:items-end lg:justify-between">
      <div className="min-w-0">
        <h1
          id={id}
          className="text-[clamp(1.8rem,2.4vw,2.15rem)] font-bold leading-tight tracking-[-0.035em] text-(--text)"
        >
          {title}
        </h1>
        <p className="mt-1.5 max-w-2xl text-[0.88rem] leading-6 text-(--muted)">
          {description}
        </p>
      </div>
      {actions ? (
        <div className="flex shrink-0 flex-wrap gap-2 pt-2 pb-0.5 sm:py-0">
          {actions}
        </div>
      ) : null}
    </header>
  );
}

export interface SegmentTab<T extends string> {
  id: T;
  label: string;
  count?: number | undefined;
  icon?: Icon;
}

/** The pill tabs of the app's lists (Coupons, Workshops). */
export function SegmentTabs<T extends string>({
  tabs,
  value,
  onChange,
  label,
  size = "md",
  className = "",
}: {
  tabs: readonly SegmentTab<T>[];
  value: T;
  onChange: (value: T) => void;
  label: string;
  size?: "md" | "lg";
  className?: string;
}) {
  const large = size === "lg";
  return (
    <div
      className={`flex max-w-full items-center gap-1 overflow-x-auto no-scrollbar rounded-[10px] border border-[color-mix(in_srgb,var(--text)_8%,transparent)] bg-[color-mix(in_srgb,var(--canvas)_80%,var(--surface))] p-1 shadow-[inset_0_1px_2px_color-mix(in_srgb,black_10%,transparent)] sm:rounded-[12px] ${className}`}
      role="tablist"
      aria-label={label}
    >
      {tabs.map((tab) => {
        const active = value === tab.id;
        const TabIcon = tab.icon;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(tab.id)}
            className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md font-semibold transition-all sm:rounded-[8px] ${
              large
                ? "h-9 px-3.5 text-[13px] sm:h-10 sm:px-4 sm:text-sm"
                : "px-3 py-1.5 text-xs"
            } ${
              active
                ? "bg-(--card-surface,var(--surface)) text-(--text) shadow-(--card-compact-shadow)"
                : "text-(--muted) hover:bg-[color-mix(in_srgb,var(--text)_5%,transparent)] hover:text-(--text)"
            }`}
          >
            {TabIcon ? (
              <TabIcon
                size={large ? 17 : 14}
                weight={active ? "fill" : "regular"}
                className={active ? "text-(--accent-ink,var(--accent))" : ""}
              />
            ) : null}
            <span>{tab.label}</span>
            {tab.count !== undefined ? (
              <span
                className={`rounded-full px-1.5 text-[0.68rem] leading-4 ${
                  active
                    ? "bg-(--accent)/12 text-(--accent-ink,var(--accent))"
                    : "opacity-70"
                }`}
              >
                {tab.count}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/** Meetings | Workshops, at the top of the Live page. */
export function LiveKindTabs({
  value,
  onChange,
  meetings,
  workshops,
}: {
  value: LiveKind;
  onChange: (value: LiveKind) => void;
  meetings?: number;
  workshops?: number;
}) {
  return (
    <SegmentTabs
      label="Meetings or workshops"
      size="lg"
      className="justify-self-start"
      value={value}
      onChange={onChange}
      tabs={[
        {
          id: "meetings",
          label: "Meetings",
          icon: UsersThree,
          ...(meetings !== undefined ? { count: meetings } : {}),
        },
        {
          id: "workshops",
          label: "Workshops",
          icon: ChalkboardTeacher,
          ...(workshops !== undefined ? { count: workshops } : {}),
        },
      ]}
    />
  );
}

/** A list card's title row, as on the Coupons page. */
export function ListCardHeader({
  id,
  title,
  description,
  children,
}: {
  id?: string;
  title: string;
  description?: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)] px-3 py-2.5 sm:px-7 sm:py-5">
      <div className="min-w-0">
        <h2
          id={id}
          className="text-base font-bold tracking-tight text-(--text) sm:text-lg"
        >
          {title}
        </h2>
        {description ? (
          <p className="mt-0.5 text-xs text-(--muted)">{description}</p>
        ) : null}
      </div>
      {children}
    </div>
  );
}

export const LIVE_SEARCH_INPUT_ID = "live-search-input";

/** The page's search box, with the Ctrl K shortcut. */
export function LiveSearch({
  value,
  onChange,
  label,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
}) {
  usePageSearchShortcut(LIVE_SEARCH_INPUT_ID);
  return (
    <label className="relative flex min-w-0 items-center sm:w-72">
      <MagnifyingGlass
        size={16}
        className="pointer-events-none absolute left-3 text-(--muted)"
      />
      <input
        id={LIVE_SEARCH_INPUT_ID}
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder="Search"
        aria-label={label}
        aria-keyshortcuts={SEARCH_SHORTCUT_ARIA_KEYSHORTCUTS}
        data-search-shortcut-target=""
        className={`${inputClass} native-search-clear-hidden w-full pl-9! pr-16!`}
      />
      {value ? (
        <button
          type="button"
          onClick={() => onChange("")}
          aria-label="Clear search"
          className="absolute right-2.5 flex size-6 cursor-pointer items-center justify-center rounded-md text-(--muted) hover:bg-[color-mix(in_srgb,var(--text)_8%,transparent)] hover:text-(--text)"
        >
          <X size={14} weight="bold" />
        </button>
      ) : (
        <span className="pointer-events-none absolute right-3 flex items-center">
          <SearchShortcutHint />
        </span>
      )}
    </label>
  );
}

/** Meetings | Workshops on the left, the search box on the right. */
export function LiveToolbar({
  tabs,
  search,
}: {
  tabs: ReactNode;
  search: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      {tabs}
      {search}
    </div>
  );
}
