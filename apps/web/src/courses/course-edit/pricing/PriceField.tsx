import { useId, type ReactNode } from "react";
import { WarningCircleIcon as WarningCircle } from "@phosphor-icons/react/WarningCircle";

/**
 * A price on the Pricing part: its name over it, the currency's sign in
 * the box, and under it the reason it cannot be saved, as it is typed.
 */
export function PriceField({
  id,
  label,
  symbol,
  value,
  placeholder,
  inputMode = "numeric",
  disabled,
  error,
  status,
  hint,
  onChange,
  onBlur,
}: {
  id: string;
  label: string;
  symbol: string;
  value: string;
  placeholder: string;
  inputMode?: "numeric" | "decimal";
  disabled: boolean;
  /** Why the value cannot be saved; shown under the field. */
  error?: string | null;
  /** A "Save failed" mark beside the name. */
  status?: ReactNode;
  /** A line under the field when there is no error. */
  hint?: string;
  onChange: (value: string) => void;
  onBlur: () => void;
}) {
  const errorId = useId();
  const hintId = useId();
  const describedBy = error ? errorId : hint ? hintId : undefined;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <span className="flex items-center gap-2">
        <label
          htmlFor={id}
          className="text-[calc(0.84375rem*var(--le-scale,1))] font-semibold text-(--text)"
        >
          {label}
        </label>
        {status}
      </span>
      <div
        className={`le-field relative flex h-10 items-center rounded-[10px] max-sm:h-11 ${
          error
            ? "border-(--danger) outline-1 -outline-offset-1 outline-(--danger)"
            : ""
        }`}
      >
        <span
          aria-hidden="true"
          className="pointer-events-none pl-3.5 text-[calc(0.875rem*var(--le-scale,1))] font-semibold text-(--le-text-3)"
        >
          {symbol}
        </span>
        <input
          id={id}
          type="text"
          inputMode={inputMode}
          pattern={inputMode === "numeric" ? "[0-9]*" : undefined}
          disabled={disabled}
          value={value}
          placeholder={placeholder}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          onChange={(event) => onChange(event.target.value)}
          onBlur={onBlur}
          className="h-full min-w-0 flex-1 border-none bg-transparent pr-3.5 pl-2 max-sm:-my-px max-sm:min-h-11 text-[calc(0.875rem*var(--le-scale,1))] font-semibold text-(--text) outline-none placeholder:text-(--le-text-4) disabled:cursor-not-allowed disabled:opacity-60"
        />
      </div>
      {error ? (
        <p
          id={errorId}
          className="m-0 flex items-start gap-1.5 text-[calc(0.78125rem*var(--le-scale,1))] leading-normal font-medium text-(--danger)"
        >
          <WarningCircle
            size={14}
            weight="bold"
            aria-hidden="true"
            className="mt-0.5 shrink-0"
          />
          {error}
        </p>
      ) : hint ? (
        <p
          id={hintId}
          className="m-0 text-[calc(0.78125rem*var(--le-scale,1))] leading-normal text-(--le-text-3)"
        >
          {hint}
        </p>
      ) : null}
    </div>
  );
}
