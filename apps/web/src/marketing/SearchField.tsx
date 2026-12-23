import { MagnifyingGlassIcon as Search } from "@phosphor-icons/react/MagnifyingGlass";
import { useEffect, useRef, useState } from "react";

import { filterControlClasses } from "../components/FilterBar";
import { useDebounce } from "../hooks/useDebounce";
import { cn } from "../lib/utils";

/** A list's search box: tells the list once typing rests. */
export function SearchField({
  label,
  value,
  onSearch,
  className,
}: {
  /** "Search people": its placeholder, and its name for screen readers. */
  label: string;
  /** What the list is searched for now. */
  value: string;
  onSearch: (search: string) => void;
  className?: string;
}) {
  const [text, setText] = useState(value);
  const debounced = useDebounce(text, 300).trim();
  const told = useRef(value);

  useEffect(() => {
    if (debounced === told.current) return;
    told.current = debounced;
    onSearch(debounced);
  }, [debounced, onSearch]);
  // Cleared from outside ("Clear filters").
  useEffect(() => {
    if (value !== told.current) {
      told.current = value;
      setText(value);
    }
  }, [value]);

  return (
    <label
      className={cn(filterControlClasses, "min-w-0 flex-1 gap-2", className)}
    >
      <Search
        size={16}
        aria-hidden="true"
        className="shrink-0 text-(--muted)"
      />
      <input
        type="search"
        value={text}
        maxLength={100}
        onChange={(event) => setText(event.target.value)}
        // In a dialog, Enter would press its main button.
        onKeyDown={(event) => {
          if (event.key === "Enter") event.preventDefault();
        }}
        placeholder={label}
        aria-label={label}
        className="w-full min-w-0 border-none bg-transparent text-sm text-ellipsis text-(--text) outline-none placeholder:text-(--muted)"
      />
    </label>
  );
}
