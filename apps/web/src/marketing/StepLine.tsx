import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { CircleIcon as Circle } from "@phosphor-icons/react/Circle";
import { CircleHalfIcon as CircleHalf } from "@phosphor-icons/react/CircleHalf";
import { WarningCircleIcon as WarningCircle } from "@phosphor-icons/react/WarningCircle";
import { Fragment } from "react";

import { cn } from "../lib/utils";

export interface Step<Id extends string | number> {
  id: Id;
  label: string;
  /** "problem": passed, with something still missing. */
  state: "done" | "problem" | "todo";
  /** Whether a press goes there. */
  open: boolean;
}

/**
 * Meta's step line, for a flex row. Without room for all the names, only the
 * current step shows its own.
 */
export function StepLine<Id extends string | number>({
  steps,
  current,
  onStep,
}: {
  steps: readonly Step<Id>[];
  current: Id;
  onStep: (step: Id) => void;
}) {
  return (
    <nav aria-label="Steps" className="@container min-w-0 flex-[1_1_16rem]">
      <ol className="m-0 flex list-none items-center gap-1 p-0">
        {steps.map(({ id, label, state, open }, index) => {
          const isCurrent = id === current;
          const Icon =
            state === "done"
              ? CheckCircle
              : state === "problem"
                ? WarningCircle
                : isCurrent
                  ? CircleHalf
                  : Circle;
          return (
            <Fragment key={id}>
              {index ? (
                <li aria-hidden="true" className="flex shrink-0 gap-1">
                  <span className="size-1 rounded-full bg-[color-mix(in_srgb,var(--text)_16%,transparent)]" />
                  <span className="size-1 rounded-full bg-[color-mix(in_srgb,var(--text)_16%,transparent)]" />
                </li>
              ) : null}
              <li className="min-w-0">
                <button
                  type="button"
                  onClick={() => onStep(id)}
                  disabled={!open || isCurrent}
                  aria-label={
                    state === "problem" ? `${label}, not finished` : label
                  }
                  aria-current={isCurrent ? "step" : undefined}
                  className={cn(
                    "inline-flex min-h-10 max-w-full items-center gap-2 rounded-lg border-none px-2 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-(--accent) enabled:cursor-pointer enabled:hover:bg-(--hover) sm:min-h-9",
                    isCurrent
                      ? "bg-(--accent)/12 text-(--accent)"
                      : "bg-transparent",
                    !isCurrent &&
                      (state === "todo" ? "text-(--muted)" : "text-(--text)"),
                  )}
                >
                  <Icon
                    size={20}
                    weight={state !== "todo" || isCurrent ? "fill" : "regular"}
                    aria-hidden="true"
                    className={cn(
                      "shrink-0",
                      !isCurrent && state === "done" && "text-emerald-600",
                      !isCurrent && state === "problem" && "text-amber-500",
                    )}
                  />
                  <span
                    className={cn(
                      "text-[15px] font-bold",
                      !isCurrent && "hidden @xl:inline",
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
