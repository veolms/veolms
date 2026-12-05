import { useState } from "react";
import type { Icon } from "@phosphor-icons/react";
import { CircleNotchIcon as CircleNotch } from "@phosphor-icons/react/CircleNotch";
import { Button } from "./Button";

interface StateButtonProps {
  /** Nothing to do: drawn as plain words ("All saved"), still a disabled button. */
  resting: boolean;
  /** The action is running: disabled, with `busyLabel`. */
  busy?: boolean;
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
        disabled={resting || busy}
        aria-label={name}
        onClick={onClick}
      >
        {resting ? (
          <RestingIcon size={16} weight="bold" aria-hidden="true" />
        ) : busy ? (
          <CircleNotch
            size={16}
            weight="bold"
            aria-hidden="true"
            className="animate-spin motion-reduce:animate-none"
          />
        ) : (
          <ActiveIcon size={16} weight="bold" aria-hidden="true" />
        )}
        <span className={labelClassName}>{label}</span>
      </Button>
      <span role="status" aria-live="polite" className="sr-only">
        {announcement}
      </span>
    </>
  );
}
