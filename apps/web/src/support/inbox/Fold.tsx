import { CaretRightIcon as CaretRight } from "@phosphor-icons/react/CaretRight";
import { useState, type ReactNode } from "react";

/** A part that is folded away until it is asked for. */
export function Fold({
  title,
  summary,
  children,
}: {
  title: string;
  summary: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <section
      aria-label={title}
      className="border-t border-[color-mix(in_srgb,var(--text)_9%,transparent)] pt-2"
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex min-h-11 w-full items-center gap-2.5 rounded-lg text-left focus-visible:outline-2 focus-visible:outline-(--accent)"
      >
        <CaretRight
          size={14}
          aria-hidden="true"
          className={`shrink-0 text-(--muted) transition-transform motion-reduce:transition-none ${open ? "rotate-90" : ""}`}
        />
        <span className="min-w-0">
          <span className="block text-sm font-semibold text-(--text)">
            {title}
          </span>
          <span className="block truncate text-xs/4.5 text-(--muted)">
            {summary}
          </span>
        </span>
      </button>
      {open ? <div className="pt-2 pb-1 pl-6">{children}</div> : null}
    </section>
  );
}
