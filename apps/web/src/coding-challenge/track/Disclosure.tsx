import type { ReactNode } from "react";
import { CaretDownIcon as CaretDown } from "@phosphor-icons/react/CaretDown";
import { FOCUS_RING } from "../../coding-practice/shared/ui";

/** A heading that opens what is under it. One on the track is open. */
export function Disclosure({
  id,
  open,
  onToggle,
  summary,
  className = "",
  children,
}: {
  id: string;
  open: boolean;
  onToggle: () => void;
  summary: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <>
      <h3>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={onToggle}
          className={`flex w-full cursor-pointer items-center gap-4 rounded-xl border-0 bg-transparent text-left font-[inherit]! text-(--text) hover:bg-(--hover) ${FOCUS_RING} ${className}`}
        >
          {summary}
          <CaretDown
            size={18}
            aria-hidden="true"
            className={`shrink-0 text-(--muted) ${open ? "rotate-180" : ""}`}
          />
        </button>
      </h3>
      <div id={id} hidden={!open}>
        {children}
      </div>
    </>
  );
}
