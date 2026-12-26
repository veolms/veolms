import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
} from "react";
import type { DiscussionReactionType } from "@veolms/contracts";
import { useHaptics } from "../../native-bridge";

const HOVER_OPEN_MS = 350;
const HOVER_CLOSE_MS = 250;
/** Shorter than the browser's own long press (its menu, text selection). */
const HOLD_MS = 320;
/** A finger that moves further than this before the hold is scrolling. */
const HOLD_SLOP_PX = 10;
/** How far above or below the row a sliding finger still picks from it. */
const SLIDE_REACH_PX = 72;

/** What opened the row of reactions. */
type OpenedBy = "hover" | "hold" | "keyboard";

/** The reaction in the row nearest to the finger, or none when it is away. */
function reactionAt(row: HTMLElement | null, x: number, y: number) {
  if (!row) return null;
  const box = row.getBoundingClientRect();
  if (
    y < box.top - SLIDE_REACH_PX ||
    y > box.bottom + SLIDE_REACH_PX ||
    x < box.left - HOLD_SLOP_PX ||
    x > box.right + HOLD_SLOP_PX
  )
    return null;
  let nearest: HTMLElement | null = null;
  let distance = Infinity;
  for (const item of row.querySelectorAll<HTMLElement>("[data-reaction]")) {
    const itemBox = item.getBoundingClientRect();
    const away = Math.abs(x - (itemBox.left + itemBox.width / 2));
    if (away < distance) {
      distance = away;
      nearest = item;
    }
  }
  return (nearest?.dataset.reaction as DiscussionReactionType) ?? null;
}

/**
 * How a like button is pressed, as on LinkedIn:
 *
 * - a click or a tap is a plain like (the button's own onClick);
 * - a mouse resting on it, a finger held on it, or Arrow Down opens the row
 *   of reactions;
 * - the holding finger can slide along the row and lift on a reaction, or
 *   lift first and tap one.
 */
export function useReactionPress({
  buttonRef,
  rowRef,
  enabled = true,
  onSelect,
}: {
  buttonRef: RefObject<HTMLButtonElement | null>;
  rowRef: RefObject<HTMLDivElement | null>;
  enabled?: boolean;
  onSelect: (reaction: DiscussionReactionType) => void;
}) {
  const haptic = useHaptics();
  const [openedBy, setOpenedBy] = useState<OpenedBy | null>(null);
  const [pointedAt, setPointedAt] = useState<DiscussionReactionType | null>(
    null,
  );
  const timer = useRef<number | undefined>(undefined);
  const heldAt = useRef(-Infinity);

  const onSelectRef = useRef(onSelect);
  useEffect(() => {
    onSelectRef.current = onSelect;
  });

  const show = useCallback((by: OpenedBy) => {
    window.clearTimeout(timer.current);
    setPointedAt(null);
    setOpenedBy(by);
  }, []);
  const close = useCallback(() => {
    window.clearTimeout(timer.current);
    setOpenedBy(null);
    setPointedAt(null);
  }, []);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  useEffect(() => {
    const button = buttonRef.current;
    if (!button || !enabled) return undefined;

    let start: { x: number; y: number } | null = null;
    let held = false;
    let slid = false;
    let current: DiscussionReactionType | null = null;

    // While held, the page, the drawer and the tabs must not follow the
    // finger: caught on the window, before any of them.
    const onTouchMove = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (!start || !touch) return;
      const moved = Math.hypot(
        touch.clientX - start.x,
        touch.clientY - start.y,
      );
      if (!held) {
        if (moved > HOLD_SLOP_PX) end();
        return;
      }
      event.stopPropagation();
      if (event.cancelable) event.preventDefault();
      // The finger rests under the row: it picks only once it slides.
      slid ||= moved > HOLD_SLOP_PX;
      if (!slid) return;
      const next = reactionAt(rowRef.current, touch.clientX, touch.clientY);
      if (next === current) return;
      current = next;
      setPointedAt(next);
      if (next) haptic("frequent-tick", 5);
    };
    const onTouchEnd = (event: TouchEvent) => {
      const picked = held ? current : null;
      // No click after a hold: it would like as well.
      if (held && event.cancelable) event.preventDefault();
      if (held) heldAt.current = performance.now();
      end();
      if (picked) onSelectRef.current(picked);
      else setPointedAt(null);
    };
    const end = () => {
      window.clearTimeout(timer.current);
      start = null;
      held = false;
      window.removeEventListener("touchmove", onTouchMove, { capture: true });
    };
    const onTouchCancel = () => {
      end();
      setPointedAt(null);
    };
    const onTouchStart = (event: TouchEvent) => {
      end();
      const touch = event.touches[0];
      if (!touch || event.touches.length !== 1) return;
      start = { x: touch.clientX, y: touch.clientY };
      slid = false;
      current = null;
      window.addEventListener("touchmove", onTouchMove, {
        capture: true,
        passive: false,
      });
      timer.current = window.setTimeout(() => {
        held = true;
        heldAt.current = performance.now();
        haptic("long-press", 12);
        show("hold");
      }, HOLD_MS);
    };
    // Browsers settle at the touch's start whether a move can be stopped:
    // this listener is what lets the window's one, added later, do it.
    const allowStopping = () => undefined;
    // Android's menu on a long press.
    const onContextMenu = (event: Event) => {
      if (start) event.preventDefault();
    };

    button.addEventListener("touchstart", onTouchStart, { passive: true });
    button.addEventListener("touchmove", allowStopping, { passive: false });
    button.addEventListener("touchend", onTouchEnd, { passive: false });
    button.addEventListener("touchcancel", onTouchCancel);
    button.addEventListener("contextmenu", onContextMenu);
    return () => {
      end();
      button.removeEventListener("touchstart", onTouchStart);
      button.removeEventListener("touchmove", allowStopping);
      button.removeEventListener("touchend", onTouchEnd);
      button.removeEventListener("touchcancel", onTouchCancel);
      button.removeEventListener("contextmenu", onContextMenu);
    };
  }, [buttonRef, enabled, haptic, rowRef, show]);

  /** For the box around the button and the row: a resting mouse. */
  const hoverProps = {
    // Pointer events, not mouse ones: a tap sends those too.
    onPointerEnter: (event: PointerEvent) => {
      if (!enabled || event.pointerType !== "mouse") return;
      window.clearTimeout(timer.current);
      if (!openedBy)
        timer.current = window.setTimeout(() => show("hover"), HOVER_OPEN_MS);
    },
    onPointerLeave: (event: PointerEvent) => {
      if (event.pointerType !== "mouse") return;
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(close, HOVER_CLOSE_MS);
    },
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (!enabled || event.key !== "ArrowDown") return;
    event.preventDefault();
    show("keyboard");
  };

  /** Whether a click only ends a hold; any other one closes the row. */
  const endsHold = () => {
    if (performance.now() - heldAt.current < 400) return true;
    const wasHeldOpen = openedBy === "hold";
    close();
    return wasHeldOpen;
  };

  return {
    openedBy,
    pointedAt,
    setPointedAt,
    close,
    hoverProps,
    onKeyDown,
    endsHold,
  };
}

/** On the button itself: no text selection, page menu or tab swipe on hold. */
export const reactionPressClasses =
  "swiper-no-swiping touch-manipulation select-none [-webkit-touch-callout:none]";
