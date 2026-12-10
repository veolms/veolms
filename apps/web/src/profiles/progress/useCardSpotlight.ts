import {
  useCallback,
  useEffect,
  useRef,
  type PointerEvent as ReactPointerEvent,
} from "react";

/** How much of the remaining distance the light covers each frame. */
const FOLLOW = 0.22;

/** Stop the frame loop once the light is this close to the pointer, in px. */
const SETTLE = 0.5;

/** Touch and reduced-motion pointers get no cursor light at all. */
function canFollow(event: ReactPointerEvent<HTMLElement>) {
  return (
    event.pointerType !== "touch" &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * A soft light that follows the pointer across a card. The pointer position is
 * kept in refs and written to the two decorative layers as CSS custom
 * properties, so moving the mouse never re-renders React. The layers register
 * those properties with `inherits: false`, so only they are restyled.
 *
 * The effect is decoration only: it is off for touch pointers and for
 * `prefers-reduced-motion`, and the layers ignore the pointer. Every card
 * calls this hook on its own, so each one tracks its own pointer.
 */
export function useCardSpotlight() {
  const spotlightRef = useRef<HTMLDivElement>(null);
  const borderRef = useRef<HTMLDivElement>(null);
  const target = useRef({ x: 0, y: 0 });
  const current = useRef({ x: 0, y: 0 });
  const frame = useRef<number | null>(null);

  const paint = useCallback(() => {
    const { x, y } = current.current;
    for (const layer of [spotlightRef.current, borderRef.current]) {
      if (!layer) continue;
      layer.style.setProperty("--mouse-x", `${x}px`);
      layer.style.setProperty("--mouse-y", `${y}px`);
    }
  }, []);

  const stop = useCallback(() => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
  }, []);

  const tick = useCallback(
    function frameStep() {
      const dx = target.current.x - current.current.x;
      const dy = target.current.y - current.current.y;
      current.current.x += dx * FOLLOW;
      current.current.y += dy * FOLLOW;
      paint();

      if (Math.abs(dx) + Math.abs(dy) > SETTLE) {
        frame.current = requestAnimationFrame(frameStep);
        return;
      }

      current.current.x = target.current.x;
      current.current.y = target.current.y;
      paint();
      frame.current = null;
    },
    [paint],
  );

  const start = useCallback(() => {
    if (frame.current !== null) return;
    frame.current = requestAnimationFrame(tick);
  }, [tick]);

  const track = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    target.current = {
      x: event.clientX - bounds.left,
      y: event.clientY - bounds.top,
    };
  }, []);

  const onPointerEnter = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (!canFollow(event)) return;
      track(event);
      // Entering, not gliding: start where the pointer is so the light does
      // not sweep in from the card's corner.
      current.current = { ...target.current };
      paint();
      start();
    },
    [paint, start, track],
  );

  const onPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (!canFollow(event)) return;
      track(event);
      start();
    },
    [start, track],
  );

  useEffect(() => stop, [stop]);

  return {
    spotlightRef,
    borderRef,
    onPointerEnter,
    onPointerMove,
    onPointerLeave: stop,
  };
}
