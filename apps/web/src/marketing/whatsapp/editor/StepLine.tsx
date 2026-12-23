import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { CircleIcon as Circle } from "@phosphor-icons/react/Circle";
import { CircleHalfIcon as CircleHalf } from "@phosphor-icons/react/CircleHalf";
import { Fragment } from "react";

import { cn } from "../../../lib/utils";

export type EditorStep = 1 | 2 | 3;

const STEPS = [
  "Set up template",
  "Edit template",
  "Submit for Review",
] as const;

/** Meta's step line. On a phone only the current step shows its name. */
export function StepLine({
  step,
  onStep,
}: {
  step: EditorStep;
  /** Goes back to an earlier step; none can be reached after submitting. */
  onStep?: (step: EditorStep) => void;
}) {
  return (
    <nav aria-label="Steps">
      <ol className="m-0 flex list-none items-center gap-1 p-0">
        {STEPS.map((label, index) => {
          const number = (index + 1) as EditorStep;
          const done = number < step || step === 3;
          const current = number === step;
          const Icon = done ? CheckCircle : current ? CircleHalf : Circle;
          return (
            <Fragment key={label}>
              {index ? (
                <li aria-hidden="true" className="flex shrink-0 gap-1">
                  <span className="size-1 rounded-full bg-[color-mix(in_srgb,var(--text)_16%,transparent)]" />
                  <span className="size-1 rounded-full bg-[color-mix(in_srgb,var(--text)_16%,transparent)]" />
                </li>
              ) : null}
              <li className="min-w-0">
                <button
                  type="button"
                  onClick={() => onStep?.(number)}
                  disabled={!onStep || number >= step}
                  aria-label={label}
                  aria-current={current ? "step" : undefined}
                  className={cn(
                    "inline-flex min-h-10 max-w-full items-center gap-2 rounded-lg border-none px-2 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-(--accent) enabled:cursor-pointer enabled:hover:bg-(--hover) sm:min-h-9",
                    current
                      ? "bg-(--accent)/12 text-(--accent)"
                      : "bg-transparent",
                    !current && (done ? "text-(--text)" : "text-(--muted)"),
                  )}
                >
                  <Icon
                    size={20}
                    weight={done || current ? "fill" : "regular"}
                    aria-hidden="true"
                    className={cn(
                      "shrink-0",
                      done && !current && "text-emerald-600",
                    )}
                  />
                  <span
                    className={cn(
                      "text-[15px] font-bold",
                      !current && "hidden sm:inline",
                    )}
                  >
                    {label}
                  </span>
                </button>
              </li>
            </Fragment>
          );
        })}
      </ol>
    </nav>
  );
}
