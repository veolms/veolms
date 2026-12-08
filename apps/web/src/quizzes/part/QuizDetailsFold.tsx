import type { ReactNode } from "react";
import { CaretRightIcon as CaretRight } from "@phosphor-icons/react/CaretRight";

/**
 * The toggle button at the top of the sheet that opens "Quiz details"
 * (description and instructions for learners).
 */
export function QuizDetailsToggle({
  open,
  controlsId,
  onToggle,
}: {
  open: boolean;
  controlsId: string;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={controlsId}
      onClick={onToggle}
      className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-lg px-2.5 text-[0.8125rem] font-semibold text-(--le-text-3) transition-colors motion-reduce:transition-none hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)"
    >
      Quiz details
      <CaretRight
        size={13}
        weight="bold"
        aria-hidden="true"
        className={`transition-transform duration-200 ease-(--lesson-editor-ease) motion-reduce:transition-none ${
          open ? "rotate-90" : ""
        }`}
      />
    </button>
  );
}

/**
 * "Quiz details", opened from the top of the sheet: the description and the
 * instructions learners read before they start.
 */
export function QuizDetailsFold({
  id,
  open,
  children,
}: {
  id: string;
  open: boolean;
  children: ReactNode;
}) {
  if (!open) return null;
  return (
    <div
      id={id}
      className="le-card mb-3.5 grid gap-3.5 rounded-xl bg-(--le-card) p-4"
    >
      {children}
    </div>
  );
}
