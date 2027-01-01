import { useMemo, type ReactNode } from "react";
import { ThemedSelect, type ThemedSelectOption } from "../../ThemedSelect";
import "./lesson-editor.css";

/** A status dot beside a choice: live (green), draft (a ring), changes (amber). */
export type DescribedSelectTone = "live" | "draft" | "changes";

export interface DescribedSelectOption<T extends string> {
  value: T;
  label: string;
  /** A second line under the label that explains the choice. */
  description?: string;
  tone?: DescribedSelectTone;
  /** A small decorative icon before the label, when it has no status dot. */
  icon?: ReactNode;
  /** More words the search finds the choice by (a currency's code). */
  searchKeywords?: string;
}

export interface DescribedSelectProps<T extends string> {
  ariaLabel: string;
  value: T;
  onValueChange: (value: T) => void;
  options: readonly DescribedSelectOption<T>[];
  disabled?: boolean;
  /** On a rail or panel (one step darker); otherwise a field on a card. */
  onPanel?: boolean;
  /** A search box over a long list (currencies). */
  searchable?: boolean;
  searchPlaceholder?: string;
  /** See `ThemedSelect`: the trigger as an ARIA select-only combobox. */
  triggerRole?: "combobox";
}

/**
 * The Edit lesson page's dropdown (spec 2.11), built on `ThemedSelect`.
 * Closed, the box shows the chosen label with its status dot and a small
 * chevron chip. Open, a raised panel fades in; each choice shows its label
 * and, when it has one, a line that explains it; the chosen one is filled
 * `--selected` with a tick.
 *
 * Names stay as `ThemedSelect` gives them: the button is
 * "<ariaLabel>: <label>" and each option is named by its label alone; its
 * description is tied to it with `aria-describedby`.
 */
export function DescribedSelect<T extends string>({
  ariaLabel,
  value,
  onValueChange,
  options,
  disabled = false,
  onPanel = false,
  searchable = false,
  searchPlaceholder,
  triggerRole,
}: DescribedSelectProps<T>) {
  const themedOptions = useMemo(
    () =>
      options.map(
        ({
          value: optionValue,
          label,
          description,
          tone,
          icon,
          searchKeywords,
        }) =>
          [
            optionValue,
            label,
            {
              description,
              searchKeywords,
              flag: tone ? (
                <span className="described-select__dot" data-tone={tone} />
              ) : (
                icon
              ),
            },
          ] as ThemedSelectOption<T>,
      ),
    [options],
  );

  return (
    <ThemedSelect
      value={value}
      onValueChange={onValueChange}
      options={themedOptions}
      disabled={disabled}
      ariaLabel={ariaLabel}
      searchable={searchable}
      searchPlaceholder={searchPlaceholder}
      triggerRole={triggerRole}
      triggerClassName={`described-select__trigger ${
        onPanel ? "described-select__trigger--panel" : ""
      }`}
      contentClassName="described-select__content"
    />
  );
}
