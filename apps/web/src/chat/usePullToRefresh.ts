import { useEffect, useRef, useState } from "react";

/** The finger moves this far before the drag counts as a pull (or not). */
const SLOP_PX = 10;
/** The disc follows the finger at half its speed, as Chrome's does. */
const RESISTANCE = 0.5;
/** How far the disc comes down before letting go refreshes. */
const TRIGGER_PX = 64;
const MAX_PX = 96;
/** The disc's size: it starts just above the list's top edge. */
const PULL_DISC_PX = 40;
/** A refresh that answers at once still shows its spinner this long. */
const MIN_SPIN_MS = 500;
const SETTLE = "transform 200ms ease-out, opacity 200ms ease-out";

/**
 * Pull down to refresh on a list that scrolls in its own element (Chats on a
 * phone). The browser's own pull to refresh (and the Android app's) only
 * works when the page itself scrolls, and Chats is a fixed screen whose page
 * must not scroll (chat.css), so pulling down did nothing (3 Dec 2026).
 *
 * Touch only. A pull starts when the list is at its top and the finger goes
 * mostly downward; any other drag (scrolling, sideways swipes, a long press)
 * is left alone. While pulling the list does not move; the disc comes down
 * with the finger and turns, and letting go past {@link TRIGGER_PX} runs
 * `onRefresh` with a spinner until it settles.
 *
 * The disc is moved by writing its style directly, so a drag does not
 * re-render the list; React hears only of the phase changes.
 */
export function usePullToRefresh(
  onRefresh: () => Promise<unknown>,
  enabled = true,
) {
  const [scroller, setScroller] = useState<HTMLElement | null>(null);
  const discRef = useRef<HTMLDivElement>(null);
  const iconRef = useRef<HTMLSpanElement>(null);
  const [refreshing, setRefreshing] = useState(false);
  const latest = useRef(onRefresh);
  latest.current = onRefresh;

  useEffect(() => {
    const list = scroller;
    const disc = discRef.current;
    if (!list || !disc || !enabled) return;

    let start: { x: number; y: number } | null = null;
    let pulling = false;
    let travel = 0;
    let busy = false;
    let settleTimer: ReturnType<typeof setTimeout> | undefined;

    const place = (y: number, animate: boolean) => {
      disc.style.transition = animate ? SETTLE : "none";
      disc.style.transform = `translateY(${y - PULL_DISC_PX}px)`;
      disc.style.opacity = String(Math.min(1, y / TRIGGER_PX));
      const icon = iconRef.current;
      if (icon) {
        icon.style.transition = disc.style.transition;
        icon.style.transform = `rotate(${(y / TRIGGER_PX) * 270}deg)`;
      }
    };

    const letGo = () => {
      start = null;
      pulling = false;
      travel = 0;
      place(0, true);
    };

    const onStart = (event: TouchEvent) => {
      start = null;
      pulling = false;
      if (busy || event.touches.length !== 1 || list.scrollTop > 0) return;
      const touch = event.touches[0]!;
      start = { x: touch.clientX, y: touch.clientY };
    };

    const onMove = (event: TouchEvent) => {
      if (!start) return;
      if (event.touches.length !== 1) {
        if (pulling) letGo();
        start = null;
        return;
      }
      const touch = event.touches[0]!;
      const dx = touch.clientX - start.x;
      const dy = touch.clientY - start.y;
      if (!pulling) {
        if (Math.abs(dx) < SLOP_PX && Math.abs(dy) < SLOP_PX) return;
        // Scrolling the list, or a sideways drag: not ours.
        if (dy <= 0 || Math.abs(dx) > dy || list.scrollTop > 0) {
          start = null;
          return;
        }
        pulling = true;
        start = { x: touch.clientX, y: touch.clientY };
      }
      // The list stays put (no glow or stretch) while the disc comes down.
      if (event.cancelable) event.preventDefault();
      travel = Math.min(
        MAX_PX,
        Math.max(0, touch.clientY - start.y) * RESISTANCE,
      );
      place(travel, false);
    };

    const onEnd = () => {
      if (!pulling) {
        start = null;
        return;
      }
      const fire = travel >= TRIGGER_PX;
      if (!fire) {
        letGo();
        return;
      }
      start = null;
      pulling = false;
      travel = 0;
      busy = true;
      setRefreshing(true);
      place(TRIGGER_PX, true);
      const began = Date.now();
      void Promise.resolve()
        .then(() => latest.current())
        .catch(() => undefined)
        .finally(() => {
          settleTimer = setTimeout(
            () => {
              busy = false;
              setRefreshing(false);
              place(0, true);
            },
            Math.max(0, MIN_SPIN_MS - (Date.now() - began)),
          );
        });
    };

    const onCancel = () => {
      if (pulling) letGo();
      start = null;
    };

    place(0, false);
    list.addEventListener("touchstart", onStart, { passive: true });
    list.addEventListener("touchmove", onMove, { passive: false });
    list.addEventListener("touchend", onEnd, { passive: true });
    list.addEventListener("touchcancel", onCancel, { passive: true });
    return () => {
      clearTimeout(settleTimer);
      list.removeEventListener("touchstart", onStart);
      list.removeEventListener("touchmove", onMove);
      list.removeEventListener("touchend", onEnd);
      list.removeEventListener("touchcancel", onCancel);
      if (busy) setRefreshing(false);
    };
  }, [scroller, enabled]);

  return { scrollerRef: setScroller, discRef, iconRef, refreshing };
}
