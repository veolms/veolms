import { useId, type ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ArrowCounterClockwiseIcon as ArrowCounterClockwise } from "@phosphor-icons/react/ArrowCounterClockwise";
import { CircleNotchIcon as CircleNotch } from "@phosphor-icons/react/CircleNotch";
import { ClockCountdownIcon as ClockCountdown } from "@phosphor-icons/react/ClockCountdown";
import { Button } from "../../components/Button";

export interface StagedChangeBarProps {
  /** Shown while a change waits; the bar slides away when this is false. */
  shown: boolean;
  /** What changed, old and new, and what saving does. */
  message: ReactNode;
  saveLabel: "Save price" | "Save access";
  onSave: () => void;
  onUndo: () => void;
  saving: boolean;
  /** Why Save is off (an invalid value); Save is on when not given. */
  offReason?: string;
  /** Why the last Save failed; the change still waits. */
  error?: string | null;
  /** Spacing around the bar where it sits. */
  className?: string;
}

/**
 * A change on a published course that waits for its own Save: what it
 * changes, "Undo" and "Save price" / "Save access". 220 ms in, 160 ms out.
 * On a phone (under 640 px) the two buttons share the bar's width.
 */
export function StagedChangeBar({
  shown,
  message,
  saveLabel,
  onSave,
  onUndo,
  saving,
  offReason,
  error,
  className = "",
}: StagedChangeBarProps) {
  const reduced = useReducedMotion();
  const reasonId = useId();
  const saveOff = saving || Boolean(offReason);
  // While the change is sent, Undo and Save are off: the bar says why.
  const reason = saving ? "Saving…" : offReason;
  return (
    <AnimatePresence initial={false}>
      {shown ? (
        <motion.div
          key="staged"
          initial={{ opacity: 0, y: reduced ? 0 : -4 }}
          animate={{
            opacity: 1,
            y: 0,
            transition: { duration: reduced ? 0 : 0.22 },
          }}
          exit={{
            opacity: 0,
            y: reduced ? 0 : -4,
            transition: { duration: reduced ? 0 : 0.16 },
          }}
          className={`flex flex-wrap items-center gap-x-4 gap-y-3 rounded-xl border border-[color-mix(in_srgb,var(--status-changes)_40%,transparent)] bg-[color-mix(in_srgb,var(--status-changes)_10%,var(--surface))] px-4 py-3 ${className}`}
        >
          <div className="flex min-w-0 flex-1 basis-64 items-start gap-2.5">
            <ClockCountdown
              size={18}
              weight="bold"
              aria-hidden="true"
              className="mt-0.5 shrink-0 text-(--status-changes)"
            />
            <div className="min-w-0 text-[calc(0.84rem*var(--le-scale,1))] leading-normal text-(--text)">
              <p className="m-0">{message}</p>
              {error ? (
                <p
                  role="alert"
                  className="m-0 mt-1 font-semibold text-(--danger)"
                >
                  Not saved: {error}
                </p>
              ) : null}
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2 max-sm:w-full">
            {reason ? (
              <span
                id={reasonId}
                className="text-[calc(0.78rem*var(--le-scale,1))] font-medium text-(--muted) max-sm:basis-full"
              >
                {reason}
              </span>
            ) : null}
            <Button
              variant="quiet"
              onClick={onUndo}
              disabled={saving}
              aria-describedby={saving ? reasonId : undefined}
              className="h-9 px-3 text-[calc(0.84rem*var(--le-scale,1))] max-sm:h-11 max-sm:flex-1"
            >
              <ArrowCounterClockwise
                size={15}
                weight="bold"
                aria-hidden="true"
              />
              Undo
            </Button>
            <Button
              variant="primary"
              elevation="flat"
              onClick={onSave}
              disabled={saveOff}
              aria-describedby={reason ? reasonId : undefined}
              className="h-9 px-3.5 text-[calc(0.84rem*var(--le-scale,1))] max-sm:h-11 max-sm:flex-1"
            >
              {saving ? (
                <CircleNotch
                  size={15}
                  weight="bold"
                  aria-hidden="true"
                  className="animate-spin motion-reduce:animate-none"
                />
              ) : null}
              {saveLabel}
            </Button>
          </div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
