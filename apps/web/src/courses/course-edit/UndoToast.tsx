import { motion, useIsPresent, useReducedMotion } from "motion/react";
import { ArrowCounterClockwiseIcon as ArrowCounterClockwise } from "@phosphor-icons/react/ArrowCounterClockwise";
import { Button } from "../../components/Button";

/**
 * "Banner removed" with "Undo", at the foot of the page while a removal
 * waits (useDelayedRemoval). 220 ms in, 160 ms out; with reduced motion it
 * only fades. It is drawn inside the page's bottom dock, whose live region
 * is always there and reads it out when it appears; at phone width the
 * dock sits above the app's bottom bar.
 */
export function UndoToast({
  text,
  onUndo,
}: {
  text: string;
  onUndo: () => void;
}) {
  const reduced = useReducedMotion();
  // A message fading out can no longer be used.
  const present = useIsPresent();
  return (
    <motion.div
      inert={!present}
      initial={{ opacity: 0, y: reduced ? 0 : 6 }}
      animate={{
        opacity: 1,
        y: 0,
        transition: { duration: reduced ? 0 : 0.22 },
      }}
      exit={{
        opacity: 0,
        y: reduced ? 0 : 6,
        transition: { duration: reduced ? 0 : 0.16 },
      }}
      className={`flex w-full max-w-md items-center justify-between gap-3 rounded-xl border border-(--border) bg-(--surface) py-2 pr-2 pl-4 text-[calc(0.86rem*var(--le-scale,1))] text-(--text) shadow-(--card-shadow) ${present ? "pointer-events-auto" : "pointer-events-none"}`}
    >
      <span className="min-w-0 truncate">{text}</span>
      <Button
        variant="quiet"
        onClick={onUndo}
        className="h-9 shrink-0 px-3 text-[calc(0.84rem*var(--le-scale,1))] whitespace-nowrap max-sm:h-11"
      >
        <ArrowCounterClockwise size={15} weight="bold" aria-hidden="true" />
        Undo
      </Button>
    </motion.div>
  );
}
