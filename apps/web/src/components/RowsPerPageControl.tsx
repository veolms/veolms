import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import {
  ORDERS_MAX_PAGE_SIZE,
  ORDERS_PAGE_SIZE_PRESETS,
} from "@veolms/contracts";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { FilterDropdown } from "./FilterDropdown";

export interface RowsPerPageControlProps {
  value: number;
  disabled?: boolean;
  onChange: (pageSize: number) => void;
  /** The words before the button. */
  label?: string;
  /** The most a custom number may be. */
  max?: number;
}

const PRESET_SET = new Set<number>(ORDERS_PAGE_SIZE_PRESETS);

/**
 * YouTube-Studio-inspired "Rows per page" selector for a list's footer
 * (Orders, Discussions): presets (10, 20, 30, 50, 100) plus an inline
 * custom row-count option.
 */
export function RowsPerPageControl({
  value,
  disabled = false,
  onChange,
  label = "Rows per page:",
  max = ORDERS_MAX_PAGE_SIZE,
}: RowsPerPageControlProps) {
  const [open, setOpen] = useState(false);
  const [customExpanded, setCustomExpanded] = useState(false);
  const [customDraft, setCustomDraft] = useState("");
  const [customError, setCustomError] = useState<string | null>(null);
  const customInputRef = useRef<HTMLInputElement>(null);
  const suppressFocusReturnRef = useRef(false);
  const labelId = useId();
  const inputId = useId();

  const isCustomActive = !PRESET_SET.has(value);

  const openChange = (next: boolean) => {
    if (next) {
      suppressFocusReturnRef.current = false;
      setCustomExpanded(isCustomActive);
      setCustomDraft(String(value));
      setCustomError(null);
    }
    setOpen(next);
  };

  useEffect(() => {
    if (open && customExpanded) {
      customInputRef.current?.focus();
      customInputRef.current?.select();
    }
  }, [open, customExpanded]);

  const pickPreset = (preset: number) => {
    if (preset !== value) suppressFocusReturnRef.current = true;
    setOpen(false);
    if (preset !== value) onChange(preset);
  };

  const applyCustom = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = customDraft.trim();
    const parsed = Number(trimmed);
    if (!trimmed || !Number.isInteger(parsed) || parsed < 1 || parsed > max) {
      setCustomError(`Enter a whole number from 1 to ${max}.`);
      customInputRef.current?.focus();
      return;
    }
    setCustomError(null);
    if (parsed !== value) suppressFocusReturnRef.current = true;
    setOpen(false);
    if (parsed !== value) onChange(parsed);
  };

  return (
    <div className="flex items-center gap-2">
      <span id={labelId} className="text-sm whitespace-nowrap text-(--muted)">
        {label}
      </span>
      <FilterDropdown
        open={open}
        onOpenChange={openChange}
        disabled={disabled}
        label={`${label.replace(/:$/, "")}: ${value}`}
        side="top"
        align="end"
        finalFocus={() => (suppressFocusReturnRef.current ? false : true)}
        triggerClassName="h-9! min-w-[4.25rem] justify-between rounded-lg! px-2.5! text-sm font-semibold tabular-nums"
        contentClassName="w-56"
        trigger={<span className="tabular-nums">{value}</span>}
      >
        <div className="border-b border-(--border) px-3.5 py-2.5">
          <p className="m-0 text-[0.6875rem] font-bold tracking-wider text-(--muted) uppercase">
            {label.replace(/:$/, "")}
          </p>
        </div>

        <div
          className="space-y-0.5 p-1.5"
          role="menu"
          aria-labelledby={labelId}
        >
          {ORDERS_PAGE_SIZE_PRESETS.map((preset) => {
            const active = value === preset;
            return (
              <button
                key={preset}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                onClick={() => pickPreset(preset)}
                className={`flex h-9 w-full items-center justify-between rounded-lg px-3 text-sm font-semibold tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-(--accent) ${
                  active
                    ? "bg-[color-mix(in_srgb,var(--accent)_14%,transparent)] text-(--accent-ink,var(--accent))"
                    : "text-(--text) hover:bg-(--hover)"
                }`}
              >
                <span>{preset}</span>
                {active && <Check size={14} weight="bold" aria-hidden="true" />}
              </button>
            );
          })}

          <div className="my-1 border-t border-(--border)" />

          <button
            type="button"
            role="menuitemradio"
            aria-checked={isCustomActive}
            aria-expanded={customExpanded}
            onClick={() => {
              setCustomExpanded((was) => !was);
              setCustomDraft(String(value));
              setCustomError(null);
            }}
            className={`flex h-9 w-full items-center justify-between rounded-lg px-3 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-(--accent) ${
              isCustomActive
                ? "bg-[color-mix(in_srgb,var(--accent)_14%,transparent)] text-(--accent-ink,var(--accent))"
                : "text-(--text) hover:bg-(--hover)"
            }`}
          >
            <span>Custom</span>
            {isCustomActive && (
              <span className="inline-flex items-center gap-1 text-xs tabular-nums">
                {value}
                <Check size={14} weight="bold" aria-hidden="true" />
              </span>
            )}
          </button>

          {customExpanded && (
            <form
              noValidate
              onSubmit={applyCustom}
              className="mt-1 space-y-2 rounded-lg border border-(--border) bg-(--canvas) p-2.5"
            >
              <label
                htmlFor={inputId}
                className="block text-[0.6875rem] font-semibold text-(--muted)"
              >
                Rows (1–{max})
              </label>
              <div className="flex items-center gap-2">
                <input
                  ref={customInputRef}
                  id={inputId}
                  type="number"
                  min={1}
                  max={max}
                  step={1}
                  inputMode="numeric"
                  value={customDraft}
                  onChange={(event) => {
                    setCustomDraft(event.target.value);
                    if (customError) setCustomError(null);
                  }}
                  placeholder="e.g. 25"
                  aria-invalid={Boolean(customError) || undefined}
                  className="h-8 min-w-0 flex-1 rounded-md border border-(--border) bg-(--card-surface) px-2.5 text-sm font-semibold text-(--text) tabular-nums outline-none focus:border-(--accent)"
                />
                <button
                  type="submit"
                  className="h-8 shrink-0 rounded-md bg-(--accent) px-3 text-xs font-semibold text-(--on-accent) hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)"
                >
                  Apply
                </button>
              </div>
              {customError && (
                <p
                  role="alert"
                  className="m-0 text-xs font-medium text-rose-500"
                >
                  {customError}
                </p>
              )}
            </form>
          )}
        </div>
      </FilterDropdown>
    </div>
  );
}
