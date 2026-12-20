import { ProhibitIcon as Prohibit } from "@phosphor-icons/react/Prohibit";
import { useId, type ReactNode } from "react";
import { handleRovingRadioKeyDown } from "../../accessibility/rovingTabFocus";

export interface SwatchOption<T extends string> {
  value: T;
  /** The swatch's accessible name ("Blue background"). */
  name: string;
  /** Classes that colour the swatch (a background, or a text colour for `mark`). */
  fill: string;
  /** A letter drawn on the swatch, for a colour that is a text colour ("A"). */
  mark?: string;
}

const SWATCH_CLASS =
  "inline-grid h-6.5 w-6.5 shrink-0 cursor-pointer place-items-center rounded-[8px] text-[calc(0.8125rem*var(--le-scale,1))] font-semibold ring-1 ring-[color-mix(in_srgb,var(--text)_14%,transparent)] ring-inset transition-[outline-color] duration-150 motion-reduce:transition-none aria-checked:outline-2 aria-checked:outline-offset-2 aria-checked:outline-(--accent) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--text)";

/**
 * A choice of colour as a row of swatches: a `radiogroup` named by
 * `label`. "None" comes first (a ring with a slash) and stands for `null`.
 * Each swatch is a 26px `radio` named by its option's `name`; the chosen
 * one has a 2px accent outline. Arrow keys move and pick, Home and End go
 * to the ends, and Tab enters and leaves the row in one step.
 */
export function SwatchRow<T extends string>({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: T | null;
  onChange: (value: T | null) => void;
  options: SwatchOption<T>[];
}) {
  const labelId = useId();
  const swatch = (
    key: string,
    name: string,
    checked: boolean,
    pick: () => void,
    className: string,
    content: ReactNode,
  ) => (
    <button
      key={key}
      type="button"
      role="radio"
      aria-checked={checked}
      aria-label={name}
      title={name}
      tabIndex={checked ? 0 : -1}
      onClick={pick}
      onKeyDown={handleRovingRadioKeyDown}
      className={`${SWATCH_CLASS} ${className}`}
    >
      {content}
    </button>
  );
  return (
    <div className="flex flex-col gap-1.5">
      <span
        id={labelId}
        className="text-xs font-semibold text-(--text-secondary)"
      >
        {label}
      </span>
      <div
        role="radiogroup"
        aria-labelledby={labelId}
        className="flex flex-wrap gap-2 p-0.5"
      >
        {swatch(
          "none",
          "None",
          value === null,
          () => onChange(null),
          "bg-transparent text-(--muted)",
          <Prohibit size={14} weight="bold" aria-hidden="true" />,
        )}
        {options.map((option) =>
          swatch(
            option.value,
            option.name,
            value === option.value,
            () => onChange(option.value),
            option.fill,
            option.mark ?? null,
          ),
        )}
      </div>
    </div>
  );
}
