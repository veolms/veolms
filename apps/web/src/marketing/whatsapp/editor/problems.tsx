import type { WhatsAppTemplateProblem } from "@veolms/contracts";
import { WarningCircleIcon as WarningCircle } from "@phosphor-icons/react/WarningCircle";
import {
  createContext,
  useContext,
  useId,
  type FocusEvent,
  type ReactNode,
} from "react";

import { cn } from "../../../lib/utils";

export interface ProblemsValue {
  problems: readonly WhatsAppTemplateProblem[];
  /** Fields the person has been in and left; all of them after "Next". */
  touched: ReadonlySet<string>;
  showAll: boolean;
  touch: (field: string) => void;
}

export const ProblemsContext = createContext<ProblemsValue>({
  problems: [],
  touched: new Set(),
  showAll: false,
  touch: () => {},
});

export interface FieldProps {
  invalid: boolean | undefined;
  describedBy: string | undefined;
}

/**
 * A field and what is wrong with it, under it. `name` is the path the
 * contract's problems use ("body", "cards.1.buttons.0.url").
 */
export function Field({
  name,
  className,
  children,
}: {
  name: string;
  className?: string;
  children: ReactNode | ((field: FieldProps) => ReactNode);
}) {
  const { problems, touched, showAll, touch } = useContext(ProblemsContext);
  const id = useId();
  const mine = problems.filter((problem) => problem.field === name);
  const shown = mine.filter(
    (problem) => problem.severity === "warning" || showAll || touched.has(name),
  );
  const invalid = shown.some((problem) => problem.severity === "error");

  function onBlur(event: FocusEvent<HTMLDivElement>) {
    // A press that leaves the field finishes first: a new message under it
    // would move the button away from under the pointer.
    if (!event.currentTarget.contains(event.relatedTarget)) {
      window.setTimeout(() => touch(name), 250);
    }
  }

  return (
    <div data-field={name} className={cn("min-w-0", className)} onBlur={onBlur}>
      {typeof children === "function"
        ? children({
            invalid: invalid || undefined,
            describedBy: shown.length ? id : undefined,
          })
        : children}
      {shown.length ? (
        <ul id={id} className="m-0 mt-1.5 grid list-none gap-1 p-0">
          {shown.map((problem) => (
            <li
              key={problem.message}
              className={cn(
                "flex items-start gap-1.5 text-[12px] leading-4",
                problem.severity === "error"
                  ? "text-rose-500"
                  : "text-amber-600",
              )}
            >
              <WarningCircle
                size={14}
                weight="fill"
                aria-hidden="true"
                className="shrink-0"
              />
              {problem.message}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** Scrolls to a field and puts the cursor in it. */
export function focusField(name: string) {
  const field = document.querySelector<HTMLElement>(
    `[data-field="${CSS.escape(name)}"]`,
  );
  if (!field) return;
  field.scrollIntoView({ block: "center" });
  field
    .querySelector<HTMLElement>("input, textarea, button, [tabindex]")
    ?.focus({ preventScroll: true });
}
