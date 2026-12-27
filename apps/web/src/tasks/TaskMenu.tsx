import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { useState, type ReactElement, type ReactNode } from "react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import { dayFromToday } from "./taskCatalog";

export interface TaskMenuOption<Value extends string> {
  value: Value;
  label: string;
  note?: string;
  icon?: ReactNode;
}

/** A team larger than this gets a box to find a person in. */
const SEARCH_ABOVE = 8;

/**
 * The small menu a task's field opens where it stands: a heading, then one
 * choice taken at once. `day` adds a line to pick another day.
 */
export function TaskMenu<Value extends string>({
  heading,
  value,
  options,
  onPick,
  trigger,
  searchable = false,
  day,
}: {
  heading: string;
  value: Value | null;
  options: readonly TaskMenuOption<Value>[];
  onPick: (value: Value) => void;
  trigger: ReactElement;
  searchable?: boolean;
  day?: { value: string; onPick: (day: string) => void };
}) {
  const [open, setOpen] = useState(false);
  // A trigger marked `aria-disabled` rests: its menu does not open.
  const resting = Boolean(
    (trigger.props as { "aria-disabled"?: boolean })["aria-disabled"],
  );
  const [query, setQuery] = useState("");
  // Typing a date changes it digit by digit: taken on Enter or on leaving.
  const [typedDay, setTypedDay] = useState<string | null>(null);
  const needle = query.trim().toLowerCase();
  const shown = needle
    ? options.filter((option) => option.label.toLowerCase().includes(needle))
    : options;

  const takeDay = (next: string) => {
    setTypedDay(null);
    setOpen(false);
    if (next && next >= dayFromToday()) day?.onPick(next);
  };

  return (
    <DropdownMenu
      open={open}
      onOpenChange={(next) => {
        if (next && resting) return;
        if (next) setQuery("");
        setTypedDay(null);
        setOpen(next);
      }}
    >
      <DropdownMenuTrigger render={trigger} />
      <DropdownMenuContent align="start" className="min-w-52">
        <p className="m-0 px-2.5 pt-1.5 pb-2 text-xs font-bold text-(--text)">
          {heading}
        </p>
        {searchable && options.length > SEARCH_ABOVE ? (
          <input
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            // The menu's own keys would take the letters.
            onKeyDown={(event) => {
              if (event.key !== "Escape" && event.key !== "ArrowDown")
                event.stopPropagation();
            }}
            placeholder="Find a person"
            aria-label="Find a person"
            className="mb-1 h-9 w-full rounded-lg border-0 bg-(--surface-strong) px-2.5 text-base! text-(--text) outline-none min-[781px]:text-sm!"
          />
        ) : null}
        {shown.length === 0 ? (
          <p className="m-0 px-2.5 py-2 text-sm text-(--muted)">
            Nobody with that name.
          </p>
        ) : null}
        {shown.map((option) => (
          <DropdownMenuItem
            key={option.value}
            aria-current={option.value === value ? "true" : undefined}
            className="min-h-10 gap-2.5"
            onClick={() => {
              if (option.value !== value) onPick(option.value);
            }}
          >
            {option.icon}
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold text-(--text)">
                {option.label}
              </span>
              {option.note ? (
                <span className="block text-xs text-(--muted)">
                  {option.note}
                </span>
              ) : null}
            </span>
            {option.value === value ? (
              <Check size={15} weight="bold" aria-hidden="true" />
            ) : null}
          </DropdownMenuItem>
        ))}
        {day ? (
          <label className="mt-1 flex items-center justify-between gap-3 border-t border-(--border) px-2.5 pt-2.5 pb-1 text-sm text-(--text-secondary)">
            Another day
            <input
              type="date"
              defaultValue={day.value}
              min={dayFromToday()}
              onKeyDown={(event) => {
                if (event.key === "Escape") return;
                event.stopPropagation();
                if (event.key === "Enter") takeDay(event.currentTarget.value);
                else if (event.key !== "Tab")
                  setTypedDay((now) => now ?? day.value);
              }}
              onChange={(event) => {
                if (typedDay === null) takeDay(event.target.value);
                else setTypedDay(event.target.value);
              }}
              onBlur={() => {
                if (typedDay && typedDay !== day.value) takeDay(typedDay);
              }}
              className="h-9 rounded-lg border-0 bg-(--surface-strong) px-2 text-base text-(--text) [color-scheme:light] min-[781px]:text-sm! [:root[data-theme=dark]_&]:[color-scheme:dark]"
            />
          </label>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
