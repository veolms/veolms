import { handleRovingRadioKeyDown } from "../../accessibility/rovingTabFocus";
import "./lesson-editor.css";

export interface ChoiceButtonOption<T extends string> {
  value: T;
  label: string;
  /** A status dot before the label (Easy, Medium, Hard). */
  dot?: "green" | "amber" | "red";
}

const DOTS = {
  green: "bg-(--status-live)",
  amber: "bg-(--status-changes)",
  red: "bg-(--danger)",
} as const;

/**
 * Two to four short fixed choices drawn side by side (spec 2.11): a
 * `radiogroup` named by `label`, each choice a `radio` button. The chosen
 * one is filled `--selected` with a 1px accent outline. Arrow keys move
 * and pick, Home and End go to the ends, and Tab enters and leaves the
 * group in one step.
 */
export function ChoiceButtons<T extends string>({
  label,
  value,
  onChange,
  options,
  disabled = false,
  touchSize = false,
}: {
  label: string;
  value: T;
  onChange: (value: T) => void;
  options: ChoiceButtonOption<T>[];
  disabled?: boolean;
  /** 44px tall at phone width (640px and under), for a touch target. */
  touchSize?: boolean;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      aria-disabled={disabled || undefined}
      className="inline-flex max-w-full flex-wrap gap-0.5 justify-self-start rounded-[10px] border border-(--le-field-line) bg-(--le-field) p-0.75"
    >
      {options.map((option) => {
        const checked = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={checked ? 0 : -1}
            disabled={disabled}
            onClick={() => {
              if (!checked) onChange(option.value);
            }}
            onKeyDown={handleRovingRadioKeyDown}
            // `max-[641px]`, not `max-sm`: `max-sm` stops below 640px, and
            // the 44px touch size must hold at 640px itself.
            className={`inline-flex h-7.5 cursor-pointer ${touchSize ? "max-[641px]:h-11" : ""} items-center gap-1.75 rounded-[7px] px-3 text-[calc(0.78125rem*var(--le-scale,1))] font-semibold whitespace-nowrap transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) disabled:cursor-not-allowed disabled:opacity-55 ${
              checked
                ? "bg-(--selected) text-(--text) ring-1 ring-(--accent) ring-inset"
                : "text-(--le-text-3) hover:bg-(--hover) hover:text-(--text)"
            }`}
          >
            {option.dot ? (
              <span
                aria-hidden="true"
                className={`h-1.75 w-1.75 shrink-0 rounded-full ${DOTS[option.dot]}`}
              />
            ) : null}
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
