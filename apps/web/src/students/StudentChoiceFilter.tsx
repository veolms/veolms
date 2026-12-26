import { useId, useState, type ReactNode } from "react";

import { CheckboxIndicator } from "../components/Checkbox";
import { FilterDropdown } from "../components/FilterDropdown";

interface Choice<Id extends string> {
  id: Id;
  label: string;
  leading?: ReactNode;
  /** At the row's right end: how many there are. */
  trailing?: ReactNode;
}

/**
 * One choice of several, in the same menu as the courses beside it
 * (`MultiSelectFilter`): ticks, Reset and Done, applied when the menu closes.
 * The tick moves and cannot be taken away. With `reverse`, a switch turns the
 * order round. (Coupons' sort menu, for two filters here.)
 */
export function StudentChoiceFilter<Id extends string>({
  name,
  note,
  buttonText,
  buttonLeading,
  options,
  value,
  reverse,
  defaultValue,
  onChange,
  triggerClassName,
  closeOnPick = false,
}: {
  /** Names the filter for assistive tech. */
  name: string;
  /** The line on top of the menu. */
  note: string;
  buttonText: string;
  buttonLeading?: ReactNode;
  options: readonly Choice<Id>[];
  value: Id;
  /** Leave out for a filter that has no order to turn round. */
  reverse?: boolean;
  defaultValue: Id;
  onChange: (value: Id, reverse: boolean) => void;
  triggerClassName?: string;
  /** One press chooses and closes the menu: no Reset or Done. */
  closeOnPick?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState({ value, reverse: Boolean(reverse) });
  const id = useId();

  const openChange = (next: boolean) => {
    if (next) setDraft({ value, reverse: Boolean(reverse) });
    else if (draft.value !== value || draft.reverse !== Boolean(reverse))
      onChange(draft.value, draft.reverse);
    setOpen(next);
  };

  return (
    <FilterDropdown
      open={open}
      onOpenChange={openChange}
      // The button may show the filter's own name or nothing: say the choice.
      label={`${name}: ${buttonText && buttonText !== name ? buttonText : options.find((option) => option.id === value)?.label}`}
      trigger={
        <>
          {buttonLeading}
          {/* Also when empty: in the filter window the last one stands right. */}
          <span title={buttonText || undefined} className="truncate">
            {buttonText}
          </span>
        </>
      }
      triggerClassName={triggerClassName}
      contentClassName="w-[22rem]"
      align="end"
    >
      <div className="flex min-h-12 items-center justify-between gap-3 border-b border-(--border) px-4 py-3">
        <span id={`${id}-note`} className="text-xs text-(--muted)">
          {draft.reverse ? `${note}, reversed` : note}
        </span>
        {reverse === undefined ? null : (
          <span className="flex items-center gap-2">
            <span
              className="text-xs font-semibold text-(--text)"
              aria-hidden="true"
            >
              Reverse
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={draft.reverse}
              aria-label="Reverse the order"
              onClick={() => setDraft({ ...draft, reverse: !draft.reverse })}
              className={`relative h-5 w-9 shrink-0 cursor-pointer rounded-full transition-colors after:absolute after:-inset-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) ${draft.reverse ? "bg-(--accent)" : "bg-[color-mix(in_srgb,var(--text)_22%,transparent)]"}`}
            >
              <span
                className={`absolute top-0.5 left-0.5 size-4 rounded-full shadow transition-transform ${draft.reverse ? "translate-x-4 bg-(--on-accent)" : "bg-white"}`}
              />
            </button>
          </span>
        )}
      </div>

      <div
        role="radiogroup"
        aria-label={name}
        aria-describedby={`${id}-note`}
        className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain py-1"
      >
        {options.map((option) => (
          <label
            key={option.id}
            className="relative flex min-h-11 min-w-0 cursor-pointer items-center gap-3 px-4 py-1.5 transition-colors hover:bg-(--hover) has-focus-visible:bg-(--hover)"
          >
            <input
              type="radio"
              name={id}
              checked={draft.value === option.id}
              onChange={() => {
                setDraft({ ...draft, value: option.id });
                if (!closeOnPick) return;
                if (option.id !== value) onChange(option.id, draft.reverse);
                setOpen(false);
              }}
              className="sr-only"
            />
            <CheckboxIndicator checked={draft.value === option.id} />
            {option.leading}
            <span className="min-w-0 flex-1 truncate text-sm font-medium text-(--text)">
              {option.label}
            </span>
            {option.trailing !== undefined ? (
              <span className="text-xs text-(--muted)">{option.trailing}</span>
            ) : null}
          </label>
        ))}
      </div>

      <div
        hidden={closeOnPick}
        className="flex items-center gap-2 border-t border-(--border) px-4 py-3 [[hidden]]:hidden"
      >
        <span className="mr-auto text-xs text-(--muted)">
          1 of {options.length} selected
        </span>
        <button
          type="button"
          onClick={() => setDraft({ value: defaultValue, reverse: false })}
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
