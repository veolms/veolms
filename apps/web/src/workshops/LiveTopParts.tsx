import { ChalkboardTeacherIcon as ChalkboardTeacher } from "@phosphor-icons/react/ChalkboardTeacher";
import { MagnifyingGlassIcon as MagnifyingGlass } from "@phosphor-icons/react/MagnifyingGlass";
import { UsersThreeIcon as UsersThree } from "@phosphor-icons/react/UsersThree";
import { XIcon as X } from "@phosphor-icons/react/X";

import { handleRovingTabKeyDown } from "../accessibility/rovingTabFocus";
import { filterControlClasses } from "../components/FilterBar";
import { usePageSearchShortcut } from "../hooks/usePageSearchShortcut";
import {
  SEARCH_SHORTCUT_ARIA_KEYSHORTCUTS,
  SearchShortcutHint,
} from "../searchShortcut";
import { LIVE_SEARCH_INPUT_ID, type LiveKind } from "./LivePageParts";

/** The staff Live page's own switch and search; learners have LivePageParts. */

const KINDS = [
  ["meetings", "Meetings", UsersThree, "text-[#3b82f6] dark:text-[#60a5fa]"],
  [
    "workshops",
    "Workshops",
    ChalkboardTeacher,
    "text-[#ea7317] dark:text-[#fb923c]",
  ],
] as const;

export function LiveKindSwitch({
  value,
  counts,
  compact,
  onChange,
}: {
  value: LiveKind;
  /** How many of each are still ahead. */
  counts: Record<LiveKind, number> | undefined;
  compact: boolean;
  onChange: (kind: LiveKind) => void;
}) {
  return (
    <div
      role="tablist"
      aria-label="Meetings or workshops"
      className={`flex h-12 shrink-0 gap-1 rounded-xl bg-[color-mix(in_srgb,var(--canvas)_80%,var(--surface))] p-1 ring-1 ring-[color-mix(in_srgb,var(--text)_9%,transparent)] ring-inset ${compact ? "w-full" : ""}`}
    >
      {KINDS.map(([kind, label, KindIcon, tone]) => {
        const active = kind === value;
        return (
          <button
            key={kind}
            type="button"
            role="tab"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            onKeyDown={handleRovingTabKeyDown}
            onClick={() => onChange(kind)}
            className={`flex h-10 cursor-pointer items-center justify-center gap-2 rounded-[9px] border-0 px-3.75 text-[0.90625rem]! font-semibold! whitespace-nowrap focus-visible:outline-2 focus-visible:outline-(--accent) max-[350px]:gap-1.5 max-[350px]:px-1.5 max-[350px]:text-[0.84375rem]! ${compact ? "flex-1" : ""} ${
              active
                ? "bg-(--surface-strong) text-(--text)"
                : "bg-transparent text-(--muted) hover:text-(--text)"
            }`}
          >
            <KindIcon
              size={18}
              weight={active ? "fill" : "regular"}
              aria-hidden="true"
              className={active ? tone : ""}
            />
            {label}
            <span className="min-w-5 rounded-full bg-[color-mix(in_srgb,var(--text)_10%,transparent)] px-1.5 text-center text-xs/5 font-bold tabular-nums">
              {counts?.[kind] ?? "–"}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function LiveSearchBox({
  value,
  label,
  compact,
  onChange,
}: {
  value: string;
  label: string;
  compact: boolean;
  onChange: (value: string) => void;
}) {
  usePageSearchShortcut(LIVE_SEARCH_INPUT_ID);
  return (
    <label
      className={`${filterControlClasses} min-w-0 gap-2.5 ${compact ? "w-full" : "w-72 shrink"}`}
    >
      <MagnifyingGlass
        size={17}
        aria-hidden="true"
        className="shrink-0 text-(--muted)"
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
        className="native-search-clear-hidden h-10 min-w-0 flex-1 border-0 bg-transparent p-0 text-base! text-(--text) outline-none placeholder:text-(--muted) min-[781px]:text-sm!"
      />
      {value ? (
        <button
          type="button"
          onClick={() => onChange("")}
          aria-label="Clear search"
          className="relative tap-area -mr-1 grid size-7 shrink-0 cursor-pointer place-items-center rounded-md text-(--muted) hover:bg-(--hover) hover:text-(--text)"
        >
          <X size={14} weight="bold" aria-hidden="true" />
        </button>
      ) : compact ? null : (
        <SearchShortcutHint />
      )}
    </label>
  );
}
