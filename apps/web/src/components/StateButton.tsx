import { useState } from "react";
import type { Icon } from "@phosphor-icons/react";
import { Button } from "./Button";
import { LoadingSpinnerIcon } from "./LoadingSpinner";

interface StateButtonProps {
  /** Nothing to do: drawn as plain words ("All saved"), still a disabled button. */
  resting: boolean;
  /** The action is running: disabled, with `busyLabel`. */
  busy?: boolean;
  /** Held back while active (e.g. a new quiz has no questions yet). */
  disabled?: boolean;
  activeLabel: string;
  restingLabel: string;
  busyLabel?: string;
  /** The button's accessible name in every state, so it is found by one name. */
  name?: string;
  activeVariant?: "primary" | "helper";
  activeIcon: Icon;
  restingIcon: Icon;
  onClick: () => void;
  className?: string;
  /** Classes for the visible words (to hide them on a phone, say). */
  labelClassName?: string;
  /**
   * Say `restingLabel` when it comes to rest (the default). Off where a
   * status line beside it already says the same.
   */
  announce?: boolean;
}

/**
 * A main action that turns into plain words when there is nothing to do
 * ("Save lesson" becomes "All saved"). It stays one `button` in every
 * state, disabled while resting or busy. A polite live region beside it
 * says `restingLabel` once each time it comes to rest, and nothing on
 * first render.
 */
export function StateButton({
  resting,
  busy = false,
  disabled = false,
  activeLabel,
  restingLabel,
  busyLabel,
  name,
  activeVariant = "primary",
  activeIcon: ActiveIcon,
  restingIcon: RestingIcon,
  onClick,
  className = "",
  labelClassName = "",
  announce = true,
}: StateButtonProps) {
  // Empty on first render, so a page that opens with nothing to save says
  // nothing; filled only when `resting` turns true, emptied when it ends.
  const [announcement, setAnnouncement] = useState("");
  const [previousResting, setPreviousResting] = useState(resting);
  if (resting !== previousResting) {
    setPreviousResting(resting);
    setAnnouncement(resting ? restingLabel : "");
  }

  const label = resting
    ? restingLabel
    : busy
      ? (busyLabel ?? activeLabel)
      : activeLabel;

  return (
    <>
      <Button
        className={className}
        variant={resting ? "resting" : activeVariant}
        elevation="flat"
        disabled={resting || busy || disabled}
        aria-label={name}
        onClick={onClick}
      >
        {resting ? (
          <RestingIcon size={16} weight="bold" aria-hidden="true" />
        ) : busy ? (
          <LoadingSpinnerIcon size={16} />
        ) : (
          <ActiveIcon size={16} weight="bold" aria-hidden="true" />
        )}
        <span className={labelClassName}>{label}</span>
      </Button>
      {announce ? (
        <span role="status" aria-live="polite" className="sr-only">
          {announcement}
        </span>
      ) : null}
    </>
  );
}
