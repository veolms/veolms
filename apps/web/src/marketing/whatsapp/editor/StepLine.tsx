import { CheckIcon as Check } from "@phosphor-icons/react/Check";

import { cn } from "../../../lib/utils";

export type EditorStep = 1 | 2 | 3;

const STEPS = [
  "Set up template",
  "Edit template",
  "Submit for review",
] as const;

export function StepLine({
  step,
  onStep,
}: {
  step: EditorStep;
  /** Goes back to an earlier step. */
  onStep: (step: EditorStep) => void;
}) {
  return (
    <nav aria-label="Steps">
      <p className="m-0 text-[13px] font-semibold text-(--text) sm:hidden">
        Step {step} of 3 · {STEPS[step - 1]}
      </p>
      <ol className="m-0 hidden list-none items-center gap-3 p-0 sm:flex">
        {STEPS.map((label, index) => {
          const number = (index + 1) as EditorStep;
          const done = number < step;
          return (
            <li key={label} className="flex min-w-0 items-center gap-3">
              {index ? (
                <span
                  aria-hidden="true"
                  className="h-px w-6 bg-[color-mix(in_srgb,var(--text)_18%,transparent)] md:w-10"
                />
              ) : null}
              <button
                type="button"
                onClick={() => onStep(number)}
                disabled={!done}
                aria-current={number === step ? "step" : undefined}
                className={cn(
                  "inline-flex min-h-10 items-center gap-2 border-none bg-transparent p-0 text-[13px] font-semibold enabled:cursor-pointer enabled:hover:underline",
                  number === step ? "text-(--text)" : "text-(--muted)",
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "grid size-6 shrink-0 place-items-center rounded-full text-[12px]",
                    number <= step
                      ? "bg-(--accent) text-(--on-accent)"
                      : "bg-[color-mix(in_srgb,var(--text)_10%,transparent)]",
                  )}
                >
                  {done ? <Check size={12} weight="bold" /> : number}
                </span>
                {label}
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
