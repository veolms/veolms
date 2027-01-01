import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import {
  useId,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import { dayFromToday } from "./taskCatalog";
import { NOBODY } from "./taskFields";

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
  headingIcon,
  value,
  options,
  onPick,
  trigger,
  searchable = false,
  searchLabel = "Find a person",
  notFound = "Nobody with that name.",
  empty,
  day,
}: {
  heading: string;
  headingIcon?: ReactNode;
  value: Value | null;
  options: readonly TaskMenuOption<Value>[];
  onPick: (value: Value) => void;
  trigger: ReactElement;
  searchable?: boolean;
  /** What the search box is for, and what it says when nothing fits. */
  searchLabel?: string;
  notFound?: string;
  /** Shown while there is no choice at all: still loading, failed, none yet. */
  empty?: ReactNode;
  day?: { value: string; onPick: (day: string) => void };
}) {
  const [open, setOpen] = useState(false);
  // A trigger marked `aria-disabled` rests: its menu does not open.
  const resting = Boolean(
    (trigger.props as { "aria-disabled"?: boolean })["aria-disabled"],
  );
  const [query, setQuery] = useState("");
  const popup = useRef<HTMLDivElement>(null);
  // Typing a date changes it digit by digit: taken on Enter or on leaving.
  const [typedDay, setTypedDay] = useState<string | null>(null);
  const [pastDay, setPastDay] = useState(false);
  const pastDayId = useId();
  const needle = query.trim().toLowerCase();
  const shown = needle
    ? options.filter((option) => option.label.toLowerCase().includes(needle))
    : options;

  // The day it already has is not a new choice.
  const isPast = (next?: string) =>
    Boolean(next && next !== day?.value && next < dayFromToday());
  const takeDay = (next: string) => {
    // A day gone by stays in the field, with the reason under it.
    if (isPast(next)) {
      // The next pick in the date picker is a choice again, not typing.
      setTypedDay(null);
      setPastDay(true);
      return;
    }
    setTypedDay(null);
    setOpen(false);
    if (next && next !== day?.value) day?.onPick(next);
  };

  return (
    <DropdownMenu
      open={open}
      // A press outside closes it and also does what it pressed.
      modal={false}
      // The keyboard starts on the value in use.
      onOpenChangeComplete={(opened) => {
        if (!opened) return;
        (
          popup.current?.querySelector<HTMLElement>("[aria-current]") ??
          popup.current?.querySelector<HTMLElement>("[role=menuitem]")
        )?.focus();
      }}
      onOpenChange={(next, { reason }) => {
        if (next && resting) return;
        // Left with Tab after a day gone by was typed: the reason stays.
        const typed =
          popup.current?.querySelector<HTMLInputElement>(
            "input[type=date]",
          )?.value;
        if (reason === "focus-out" && isPast(typed)) return;
        if (next) setQuery("");
        setTypedDay(null);
        setPastDay(false);
        setOpen(next);
      }}
    >
      <DropdownMenuTrigger render={trigger} />
      <DropdownMenuContent
        ref={popup}
        align="start"
        className="w-[19rem] rounded-2xl! [&_input[type=date]]:shrink-0"
        // 1 to 9 take the choice at that place, 0 takes "Nobody".
        onKeyDown={(event) => {
          // Tab closes a menu, but not the one with a date to reach.
          if (event.key === "Tab" && !event.shiftKey && day) {
            event.preventDefault();
            event.stopPropagation();
            popup.current
              ?.querySelector<HTMLElement>("input[type=date]")
              ?.focus();
            return;
          }
          if (!/^\d$/u.test(event.key)) return;
          if (event.ctrlKey || event.metaKey || event.altKey) return;
          event.preventDefault();
          event.stopPropagation();
          const option =
            event.key === "0"
              ? options.find((item) => item.value === NOBODY)
              : shown[Number(event.key) - 1];
          if (!option) return;
          setOpen(false);
          if (option.value !== value) onPick(option.value);
        }}
      >
        <p className="-mx-1.5 mt-0 mb-1.5 flex items-center gap-3 border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)] px-4 pt-2 pb-3 text-[0.8125rem] font-semibold text-(--text)">
          <span aria-hidden="true" className="flex text-(--muted)">
            {headingIcon}
          </span>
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
            placeholder={searchLabel}
            aria-label={searchLabel}
            className="mb-1 h-9 w-full rounded-lg border-0 bg-(--surface-strong) px-2.5 text-base! text-(--text) outline-none min-[781px]:text-sm!"
          />
        ) : null}
        {options.length === 0 && empty ? (
          empty
        ) : shown.length === 0 ? (
          <p className="m-0 px-2.5 py-2 text-sm text-(--muted)">{notFound}</p>
        ) : null}
        {shown.map((option) => (
          <DropdownMenuItem
            key={option.value}
            aria-current={option.value === value ? "true" : undefined}
            className="min-h-11 gap-3"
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
              aria-invalid={pastDay || undefined}
              aria-describedby={pastDay ? pastDayId : undefined}
              onChange={(event) => {
                setPastDay(false);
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
        {pastDay ? (
          <p
            id={pastDayId}
            role="alert"
            className="m-0 px-2.5 pb-1 text-xs font-medium text-rose-500"
          >
            Pick today or later.
          </p>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
