import { MagnifyingGlassIcon as MagnifyingGlass } from "@phosphor-icons/react/MagnifyingGlass";
import { XIcon as X } from "@phosphor-icons/react/X";

import {
  SEARCH_SHORTCUT_ARIA_KEYSHORTCUTS,
  SearchShortcutHint,
} from "../searchShortcut";
import { filterControlClasses } from "./FilterBar";

/** The search control of a filter row (see `ListFilters`). */
export function SearchField({
  id,
  value,
  onChange,
  placeholder,
  label,
  autoFocus,
  maxLength,
  className = "",
  shortcut = false,
}: {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  label: string;
  autoFocus?: boolean;
  maxLength?: number;
  className?: string;
  /** The page's main search: Ctrl+K (⌘K on a Mac) jumps to it. */
  shortcut?: boolean;
}) {
  return (
    <label
      className={`${filterControlClasses} min-w-0 flex-1 cursor-text gap-2.5 ${className}`}
    >
      <span className="sr-only">{label}</span>
      <MagnifyingGlass
        size={17}
        aria-hidden="true"
        className="shrink-0 text-(--muted)"
      />
      <input
        id={id}
        type="search"
        value={value}
        autoFocus={autoFocus}
        maxLength={maxLength}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        className="w-full min-w-0 border-0 bg-transparent p-0 text-xs text-(--text-secondary) placeholder-(--muted) outline-none md:text-sm [&::-webkit-search-cancel-button]:hidden"
        data-search-shortcut-target={shortcut ? "" : undefined}
        aria-keyshortcuts={
          shortcut ? SEARCH_SHORTCUT_ARIA_KEYSHORTCUTS : undefined
        }
      />
      {shortcut ? <SearchShortcutHint /> : null}
      {value ? (
        <button
          type="button"
          onClick={() => onChange("")}
          aria-label="Clear search"
          className="tap-area relative cursor-pointer text-(--muted) hover:text-(--text)"
        >
          <X size={14} />
        </button>
      ) : null}
    </label>
  );
}
