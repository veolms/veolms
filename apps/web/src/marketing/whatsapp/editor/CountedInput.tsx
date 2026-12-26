import type { ComponentProps } from "react";

import { cn } from "../../../lib/utils";
import { fieldClass } from "../../../workshops/workshopHelpers";

/** A text field with its character count inside, at the end. */
export function CountedInput({
  max,
  value,
  className,
  ...input
}: Omit<ComponentProps<"input">, "value"> & { max: number; value: string }) {
  return (
    <span className="relative block min-w-0">
      <input
        {...input}
        value={value}
        maxLength={max}
        className={cn(
          fieldClass,
          "w-full disabled:opacity-60",
          max > 999 ? "pr-20 sm:pr-20" : "pr-16 sm:pr-16",
          className,
        )}
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-[13px] text-(--muted) tabular-nums"
      >
        {value.length}/{max}
      </span>
    </span>
  );
}
