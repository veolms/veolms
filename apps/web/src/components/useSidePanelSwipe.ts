import { useEffect, useRef, useState } from "react";

import type { SidePanelStep } from "./SidePanel";

/** How far a finger has to travel sideways to move to the next item. */
const STEP_SWIPE_DISTANCE = 72;
/** How far a finger travels before the gesture is given a direction. */
const AXIS_DECISION_DISTANCE = 10;
/** A gesture counts as vertical only when it is clearly steeper than this. */
const VERTICAL_STEEPNESS = 1.5;
/** The sheet follows a sideways finger at this share of its travel. */
const STEP_SWIPE_FOLLOW = 0.5;

/**
 * A sideways swipe on the phone sheet moves to the item before or
 * after this one, as on the lesson page's thread sheet
 * (useThreadSwipeAxisLock): touches are read on the window before the
 * drawer sees them, held back until the finger has travelled far enough to
 * tell the direction, and then a clearly vertical gesture is left to the
 * drawer (and the content's scrolling) while any other is kept from it for
 * the rest of the touch. Without that the drawer dragged up and down with a
 * sideways swipe, and the content followed the finger one to one, so the
 * whole sheet moved too much. The content trails the finger at half its
 * travel, and the new item slides in from the side swiped towards. A
 * swipe that starts in the reply box, a code block or a menu is left to
 * them.
 */
export function useSidePanelSwipe(step: SidePanelStep | undefined) {
  // State, not a ref: the drawer can put its content on the page after this
  // hook's first effect, and the listeners must follow the element.
  const [surface, surfaceRef] = useState<HTMLDivElement | null>(null);
  const stepRef = useRef(step);
  useEffect(() => {
    stepRef.current = step;
  });
  const [enterFrom, setEnterFrom] = useState<"left" | "right" | null>(null);

  useEffect(() => {
    const win = surface?.ownerDocument.defaultView;
    if (!surface || !win) return undefined;

    let gesture: {
      x: number;
      y: number;
      axis: "x" | "y" | null;
      dx: number;
    } | null = null;

    const setOffset = (dx: number, animate: boolean) => {
      surface.style.transition = animate ? "transform 160ms ease-out" : "none";
      surface.style.transform = dx ? `translate3d(${dx}px,0,0)` : "";
    };

    /** The gesture is over without a step: the sheet goes back. */
    const cancel = () => {
      if (gesture?.axis === "x") setOffset(0, true);
      gesture = null;
    };

    const onTouchStart = (event: TouchEvent) => {
      cancel();
      const touch = event.touches[0];
      const target = event.target as Element | null;
      gesture =
        stepRef.current &&
        touch &&
        event.touches.length === 1 &&
        !target?.closest(
          "[data-thread-reply-composer], pre, .cm-editor, [role=menu], [data-comment-like], input, textarea",
        )
          ? { x: touch.clientX, y: touch.clientY, axis: null, dx: 0 }
          : null;
    };

    const onTouchMove = (event: TouchEvent) => {
      const touch = event.touches[0];
      const current = stepRef.current;
      if (event.touches.length !== 1) cancel();
      if (!gesture || !touch || !current) return;
      const dx = touch.clientX - gesture.x;
      const dy = touch.clientY - gesture.y;
      if (gesture.axis === null) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < AXIS_DECISION_DISTANCE) {
          // Not yet known: kept from the drawer so it does not start.
          event.stopPropagation();
          return;
        }
        gesture.axis =
          Math.abs(dy) > Math.abs(dx) * VERTICAL_STEEPNESS ? "y" : "x";
      }
      if (gesture.axis === "y") return;
      event.stopPropagation();
      if (event.cancelable) event.preventDefault();
      gesture.dx = dx;
      const canGo = dx < 0 ? current.hasNext : current.hasPrev;
      // At either end of the list the sheet only gives a little.
      setOffset(dx * (canGo ? STEP_SWIPE_FOLLOW : 0.15), false);
    };

    const onTouchEnd = () => {
      const ended = gesture;
      gesture = null;
      const current = stepRef.current;
      if (!ended || ended.axis !== "x" || !current) return;
      if (ended.dx <= -STEP_SWIPE_DISTANCE && current.hasNext) {
        setOffset(0, false);
        setEnterFrom("right");
        current.onNext();
      } else if (ended.dx >= STEP_SWIPE_DISTANCE && current.hasPrev) {
        setOffset(0, false);
        setEnterFrom("left");
        current.onPrev();
      } else {
        setOffset(0, true);
      }
    };

    surface.addEventListener("touchstart", onTouchStart, { passive: true });
    // Window capture runs before the drawer's own listener on the document.
    win.addEventListener("touchmove", onTouchMove, {
      capture: true,
      passive: false,
    });
    win.addEventListener("touchend", onTouchEnd, { capture: true });
    win.addEventListener("touchcancel", cancel, { capture: true });
    return () => {
      surface.removeEventListener("touchstart", onTouchStart);
      win.removeEventListener("touchmove", onTouchMove, { capture: true });
      win.removeEventListener("touchend", onTouchEnd, { capture: true });
      win.removeEventListener("touchcancel", cancel, { capture: true });
    };
  }, [surface]);

  return {
    surfaceRef,
    enterClassName:
      enterFrom === "right"
        ? "animate-in fade-in slide-in-from-right-10 duration-200"
        : enterFrom === "left"
          ? "animate-in fade-in slide-in-from-left-10 duration-200"
          : "",
  };
}
