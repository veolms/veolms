import { LockSimpleIcon as LockSimple } from "@phosphor-icons/react/LockSimple";
import { LockSimpleOpenIcon as LockSimpleOpen } from "@phosphor-icons/react/LockSimpleOpen";
import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { cn } from "../../lib/utils";
import { useHaptics } from "../../native-bridge";
import { useBackDismiss } from "../../navigation/useBackDismiss";
import { holdBackInput } from "./screenLockGuard";

/** "Unlock" goes this long after the last touch. */
const UNLOCK_SHOWN_MS = 3_000;
/** A second tap this soon is the same tap: not locked and unlocked at once. */
const TAP_AGAIN_MS = 500;
/** Back pressed this soon after unlocking was still meant for the lock. */
const BACK_QUIET_MS = 600;

/**
 * The lock in the top right corner of a video or photo that fills a phone
 * held sideways, the same in a lesson and in a chat. One tap locks: the
 * padlock stays where it is and closes, "Unlock" opens to its left, and
 * nothing else answers (touches, swipes, zoom, keys, Back) while the video
 * plays on. "Unlock" hides by itself; a touch anywhere brings only it back.
 *
 * The page keeps `locked` and hides its own controls while it is set. It
 * gives the button's place in `className`.
 */
export function ScreenLock({
  locked,
  onLockedChange,
  visible,
  fullscreen,
  className,
}: {
  locked: boolean;
  onLockedChange: (locked: boolean) => void;
  /** The controls are on screen: the open padlock shows with them. */
  visible: boolean;
  /** The screen is the page's (see the effect that unlocks). */
  fullscreen: boolean;
  className?: string;
}) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const haptic = useHaptics();
  const toggledAt = useRef(Number.NEGATIVE_INFINITY);
  // The last touch while locked. "Unlock" is up until the time is over.
  const [touches, setTouches] = useState(0);
  const [unlockShown, setUnlockShown] = useState(false);
  const shown = locked ? unlockShown : visible;

  const showUnlock = useCallback(() => {
    setUnlockShown(true);
    setTouches((count) => count + 1);
  }, []);

  /** A small shake: this is the button to press. */
  const shake = useCallback(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    buttonRef.current?.animate(
      { translate: ["0", "4px 0", "-3px 0", "0"], offset: [0, 0.3, 0.65, 1] },
      { duration: 320, easing: "ease" },
    );
  }, []);

  useEffect(() => {
    if (!locked) return undefined;
    showUnlock();
    return () => setUnlockShown(false);
  }, [locked, showUnlock]);

  useEffect(() => {
    if (!locked) return undefined;
    const timer = setTimeout(() => setUnlockShown(false), UNLOCK_SHOWN_MS);
    return () => clearTimeout(timer);
  }, [locked, touches]);

  const answer = useRef<(event?: Event) => void>(() => undefined);
  useEffect(() => {
    answer.current = (event) => {
      if (unlockShown) shake();
      // The keyboard is taken to the one button that answers it, on screen
      // first: a hidden one takes no focus.
      if (event?.type === "keydown") {
        flushSync(showUnlock);
        buttonRef.current?.focus({ preventScroll: true });
      } else {
        showUnlock();
      }
    };
  }, [shake, showUnlock, unlockShown]);

  useEffect(() => {
    if (!locked) return undefined;
    return holdBackInput({
      button: () => buttonRef.current,
      onBlocked: (event) => answer.current(event),
    });
  }, [locked]);

  // Back stays with the lock, and a moment longer: pressed as the screen is
  // unlocked, it would close what was just being watched.
  const [backQuiet, setBackQuiet] = useState(false);
  useEffect(() => {
    if (locked) {
      setBackQuiet(true);
      return undefined;
    }
    const timer = setTimeout(() => setBackQuiet(false), BACK_QUIET_MS);
    return () => clearTimeout(timer);
  }, [locked]);
  useBackDismiss({
    open: locked || backQuiet,
    onDismiss: () => {
      if (locked) answer.current();
      return false;
    },
  });

  // A page cannot keep the phone itself from leaving full screen (its Back
  // or a swipe from the edge). Then the lock goes too, so nobody is stuck.
  const wasFullscreen = useRef(fullscreen);
  useEffect(() => {
    const left = wasFullscreen.current && !fullscreen;
    wasFullscreen.current = fullscreen;
    if (left && locked) onLockedChange(false);
  }, [fullscreen, locked, onLockedChange]);

  return (
    <button
      ref={buttonRef}
      type="button"
      aria-label={locked ? "Unlock the screen" : "Lock the screen"}
      // A swipe that starts here is not the player's.
      data-player-fullscreen-swipe-ignore=""
      data-no-viewer-swipe=""
      inert={!shown}
      onClick={(event) => {
        event.stopPropagation();
        if (event.timeStamp - toggledAt.current < TAP_AGAIN_MS) return;
        toggledAt.current = event.timeStamp;
        haptic(locked ? "toggle-off" : "toggle-on", 12);
        // Locked with a finger, the button does not keep the keyboard: the
        // next Space would unlock.
        if (event.detail > 0) event.currentTarget.blur();
        onLockedChange(!locked);
      }}
      className={cn(
        "pointer-events-auto flex h-11.5 min-w-11.5 cursor-pointer touch-manipulation flex-row-reverse items-center rounded-full border-0 p-0 text-white duration-200 select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white motion-reduce:transition-none",
        locked
          ? "bg-[rgb(12_18_28/0.72)] shadow-[inset_0_1px_3px_rgb(255_255_255/0.22),0_6px_20px_rgb(4_12_24/0.18)] hover:bg-[rgb(40_48_60/0.75)]"
          : "bg-transparent hover:bg-white/12 [&_svg]:drop-shadow-[0_1px_2px_rgb(0_0_0/0.5)]",
        // There at once when shown (a button still turning visible takes no
        // focus), gone once it has faded.
        shown
          ? "transition-[opacity,background-color]"
          : "pointer-events-none invisible opacity-0 transition-[opacity,visibility,background-color]",
        className,
      )}
    >
      <span className="grid size-11.5 shrink-0 place-items-center">
        {locked ? (
          <LockSimple size={22} weight="fill" />
        ) : (
          <LockSimpleOpen size={22} />
        )}
      </span>
      <span
        className={cn(
          "block overflow-hidden text-sm font-semibold whitespace-nowrap transition-[max-width] duration-280 ease-[ease] motion-reduce:transition-none",
          locked ? "max-w-21" : "max-w-0",
        )}
      >
        <span className="pl-4.5">Unlock</span>
      </span>
    </button>
  );
}
