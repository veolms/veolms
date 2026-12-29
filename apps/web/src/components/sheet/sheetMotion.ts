/**
 * The motion and touch code of the sheet: plain DOM, no React. Only
 * `transform` and `opacity` are ever written, so a drag or a slide costs no
 * layout. A sheet's position is `y`, the pixels it is pushed away from fully
 * open: down for a bottom sheet, right for a side drawer.
 */

export type SheetAxis = "x" | "y";

/** What the elements that move with a sheet look like at a position. */
export type MotionFrames = ReadonlyArray<
  readonly [HTMLElement, Partial<Record<"transform" | "opacity", string>>]
>;

/** A finger slips a few px in a tap: nothing is dragged before this. */
const DRAG_SLOP = 6;
export const OPEN_MS = 240;
const SETTLE_MS = 240;
const EASE = "cubic-bezier(0.22,1,0.36,1)";

export const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

/** A leaving sheet takes as long as the way it has left, at the finger's speed. */
export const closeDuration = (distance: number, speed: number) =>
  clamp(distance / Math.max(speed, 3), 100, 220);

/** Past the top the sheet follows a fifth of the finger, up to 24px. */
export const rubberBand = (past: number) => Math.min(24, past * 0.2);

/**
 * The finger's speed at release in px/ms (positive is downward), over its last
 * 100ms; 0 when it had come to rest before lifting.
 */
export function releaseSpeed(
  samples: ReadonlyArray<readonly [time: number, y: number]>,
  now: number,
) {
  const last = samples[samples.length - 1];
  if (!last || now - last[0] > 80) return 0;
  const first = samples.find(([time]) => last[0] - time <= 100) ?? last;
  return (last[1] - first[1]) / Math.max(16, last[0] - first[0]);
}

/**
 * Where a released sheet goes: the index of a stop (an offset from fully
 * open), or null to close. Thrown at 0.5px/ms or faster it goes one stop on
 * from the one it was dragged `from`, and closes when thrown past the last
 * one. Dragged beyond that next stop, or left slowly, it goes to the nearest
 * stop, or closes when past `closeShare` of the way out.
 */
export function releaseTarget(
  y: number,
  speed: number,
  stops: readonly number[],
  height: number,
  closeShare = 0.5,
  from = y,
): number | null {
  const nearest = (offsets: readonly number[], to: number) =>
    offsets.reduce((a, b) => (Math.abs(b - to) < Math.abs(a - to) ? b : a));
  if (speed > 0.5) {
    const below = stops.filter((stop) => stop > from + 1);
    if (!below.length) return null;
    const next = Math.min(...below);
    if (y < next) return stops.indexOf(next);
  } else if (speed < -0.5) {
    const above = stops.filter((stop) => stop < from - 1);
    const next = above.length ? Math.max(...above) : Math.min(...stops);
    if (y > next) return stops.indexOf(next);
  }
  const lowest = Math.max(...stops);
  if (y > lowest + (height - lowest) * closeShare) return null;
  return stops.indexOf(nearest(stops, y));
}

export type SheetMotion = ReturnType<typeof createSheetMotion>;

/** `frames(y)` lists the sheet first, then whatever moves with it. */
export function createSheetMotion(
  frames: (y: number) => MotionFrames,
  axis: SheetAxis = "y",
  /** A slide has ended where it was going. */
  settled: () => void = () => {},
) {
  let y = 0;
  let animations: Animation[] = [];
  let frame = 0;

  const write = () => {
    frame = 0;
    for (const [element, style] of frames(y))
      Object.assign(element.style, style);
  };
  const cancelFrame = () => {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
  };
  /** Takes the sheet where it is on screen, mid-slide or not. */
  const stop = () => {
    if (!animations.length) return;
    const sheet = frames(y)[0]![0];
    const matrix = new DOMMatrixReadOnly(getComputedStyle(sheet).transform);
    y = axis === "y" ? matrix.m42 : matrix.m41;
    for (const animation of animations) animation.cancel();
    animations = [];
    write();
  };

  return {
    get y() {
      return y;
    },
    get moving() {
      return animations.length > 0;
    },
    stop,
    /** Under the finger: written once per frame. */
    drag(next: number) {
      y = next;
      if (!frame) frame = requestAnimationFrame(write);
    },
    jump(next: number) {
      stop();
      cancelFrame();
      y = next;
      write();
    },
    /** Slides to `target`, leaving at `speed` (px/ms) so there is no jump. */
    to(target: number, duration: number, speed = 0) {
      cancelFrame();
      stop();
      const from = frames(y);
      const distance = target - y;
      y = target;
      const to = frames(target);
      const slope = distance ? clamp((speed * duration) / distance, 0, 4) : 0;
      const options: KeyframeAnimationOptions = {
        duration: matchMedia("(prefers-reduced-motion: reduce)").matches
          ? 0
          : duration,
        easing: slope
          ? `cubic-bezier(0.25,${Math.min(1, 0.25 * slope).toFixed(3)},0.36,1)`
          : EASE,
        fill: "both",
      };
      const started: Animation[] = [];
      from.forEach(([element, style], index) => {
        const end = to[index]![1];
        // Chrome keeps an animation that changes nothing on the main thread.
        if (style.transform === end.transform && style.opacity === end.opacity)
          Object.assign(element.style, end);
        else started.push(element.animate([style, end], options));
      });
      animations = started;
      const settle = () => {
        if (animations !== started) return;
        write();
        for (const animation of started) animation.cancel();
        animations = [];
        settled();
      };
      if (started[0]) started[0].finished.then(settle, () => {});
      else settle();
    },
  };
}

type SheetDragOptions = {
  motion: SheetMotion;
  axis: SheetAxis;
  /** The position at which the sheet is gone. */
  height: () => number;
  /** Offsets from fully open at which the sheet rests. */
  stops: () => readonly number[];
  /** Left this share of the way out, it closes. */
  closeShare?: number;
  onStop: (index: number) => void;
  /** Thrown or dragged away: the sheet is to leave, at `speed`. */
  onClose: (speed: number) => void;
};

/** A zoomed page is for panning: the sheet leaves its touches alone. */
const isZoomed = () => (window.visualViewport?.scale ?? 1) > 1.02;

/** What scrolls on `axis` at `target`, up to the sheet, the nearest first. */
function findScrollers(target: Element, sheet: HTMLElement, axis: SheetAxis) {
  const scrollers: HTMLElement[] = [];
  for (
    let node: Element | null = target;
    node && node !== sheet.parentElement;
    node = node.parentElement
  ) {
    if (
      node instanceof HTMLElement &&
      (axis === "y"
        ? node.scrollHeight > node.clientHeight &&
          /auto|scroll/.test(getComputedStyle(node).overflowY)
        : node.scrollWidth > node.clientWidth &&
          // A text box scrolls sideways whatever its overflow says.
          (node instanceof HTMLInputElement ||
            /auto|scroll/.test(getComputedStyle(node).overflowX)))
    )
      scrollers.push(node);
  }
  return scrollers;
}

/**
 * A scroller's end must not hand the rest of a swipe to the page behind. Only
 * the outermost one holds it, and only on its own axis, so a box inside a list
 * still passes the swipe on to the list.
 */
function holdSwipe(target: Element, sheet: HTMLElement, axis: SheetAxis) {
  const scrollers = findScrollers(target, sheet, axis);
  const outermost = scrollers[scrollers.length - 1];
  if (outermost)
    outermost.style[
      axis === "y" ? "overscrollBehaviorY" : "overscrollBehaviorX"
    ] = "contain";
  return scrollers;
}

/**
 * A handle pulls the sheet whatever is scrolled under it. A bar that sticks to
 * the top of a list (`data-drawer-handle="stuck"`) is one only while stuck.
 */
function isOnHandle(target: Element, sheet: HTMLElement, axis: SheetAxis) {
  const handle = target.closest<HTMLElement>(
    "[data-slot='drawer-swipe-handle'], [data-drawer-handle]",
  );
  if (!handle) return false;
  if (handle.dataset.drawerHandle !== "stuck") return true;
  if (axis !== "y") return false;
  const scroller = findScrollers(handle, sheet, "y")[0];
  if (!scroller || scroller.scrollTop <= 0) return false;
  return (
    handle.getBoundingClientRect().top - scroller.getBoundingClientRect().top <=
    (Number.parseFloat(getComputedStyle(handle).top) || 0) + 1
  );
}

/**
 * Text is selected in the sheet: a finger there is selecting or copying. The
 * page's own selection does not report a text field's, so the field is asked.
 */
function hasSelection(sheet: HTMLElement, target: Element) {
  if (
    (target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement) &&
    target === document.activeElement &&
    target.selectionStart !== target.selectionEnd
  )
    return true;
  const selection = window.getSelection();
  return Boolean(
    selection && !selection.isCollapsed && sheet.contains(selection.anchorNode),
  );
}

/** Whether this press belongs to something else than the sheet. */
export function isLeftAlone(target: Element, sheet: HTMLElement) {
  if (target.closest("[data-base-ui-swipe-ignore], input[type='range']"))
    return true;
  // Something inside that drags by itself has taken the touches for its own.
  for (let node: Element | null = target; node && node !== sheet;) {
    if (getComputedStyle(node).touchAction === "none") return true;
    node = node.parentElement;
  }
  // A writing box drags the sheet like anything else, also while it has the
  // cursor, unless text is selected.
  return hasSelection(sheet, target);
}

/**
 * Drags an open sheet. Listens on the sheet only, never on the document, and
 * calls preventDefault only on a move that is the sheet's: a tap, a sideways
 * move, a list that can still scroll, a second finger and a zoomed page are
 * left to the browser. A mouse or pen drags from the handle.
 */
export function attachSheetDrag(
  sheet: HTMLElement,
  {
    motion,
    axis,
    height,
    stops,
    closeShare,
    onStop,
    onClose,
  }: SheetDragOptions,
) {
  let state: "idle" | "pressed" | "dragging" = "idle";
  let startX = 0;
  let startY = 0;
  let base = 0;
  let onHandle = false;
  let pressedOn: Element = sheet;
  let scrollers: HTMLElement[] = [];
  let samples: [number, number][] = [];

  /** Where the slide a press caught was going: the sheet's own state. */
  let heading: number | null = null;

  const rest = () => {
    const all = stops();
    return all.reduce((a, b) =>
      Math.abs(b - motion.y) < Math.abs(a - motion.y) ? b : a,
    );
  };
  /** A press that turned out not to be a drag may have caught a slide. */
  const letGo = () => {
    state = "idle";
    const to = heading ?? rest();
    heading = null;
    if (!motion.moving && motion.y !== to) motion.to(to, SETTLE_MS);
  };

  const press = (x: number, y: number, target: Element) => {
    if (isZoomed() || isLeftAlone(target, sheet)) return;
    pressedOn = target;
    onHandle = isOnHandle(target, sheet, axis);
    scrollers = holdSwipe(target, sheet, axis);
    // The page behind scrolls downwards: a side drawer's lists hold that too.
    if (axis === "x") holdSwipe(target, sheet, "y");
    // While it slides, `y` is where it is going.
    if (motion.moving) heading = stops().includes(motion.y) ? motion.y : null;
    motion.stop();
    base = motion.y;
    startX = x;
    startY = y;
    state = "pressed";
  };

  /** True when the move is the sheet's. */
  const move = (x: number, y: number, time: number, cancelable: boolean) => {
    if (state === "idle") return false;
    if (state === "pressed") {
      const dx = x - startX;
      const dy = y - startY;
      if (!dx && !dy) return false;
      const along = axis === "y" ? dy : dx;
      const across = axis === "y" ? dx : dy;
      // At any stop a list with more to show scrolls under the finger; the
      // sheet goes up from its handle, or once the list is at its end.
      const scrolls =
        !onHandle &&
        scrollers.some((node) => {
          const at = axis === "y" ? node.scrollTop : node.scrollLeft;
          if (along > 0) return at > 0;
          if (motion.y <= Math.min(...stops())) return true;
          return axis === "y"
            ? node.scrollHeight - node.clientHeight - at >= 1
            : node.scrollWidth - node.clientWidth - at >= 1;
        });
      // A long press selects text after the touch has started.
      const ours =
        cancelable &&
        Math.abs(across) <= Math.abs(along) &&
        !scrolls &&
        !hasSelection(sheet, pressedOn);
      // Below the slop no click is lost. A move that would be the sheet's is
      // claimed all the same: iOS Safari keeps the whole touch for its own
      // scrolling once one gets through.
      if (Math.max(Math.abs(dx), Math.abs(dy)) < DRAG_SLOP)
        return ours && along !== 0;
      if (!ours) {
        letGo();
        return false;
      }
      state = "dragging";
      heading = null;
      sheet.setAttribute("data-swiping", "");
      startX = x;
      startY = y;
      samples = [];
    }
    const at = axis === "y" ? y : x;
    const raw = base + at - (axis === "y" ? startY : startX);
    const top = Math.min(...stops());
    motion.drag(raw >= top ? raw : top - rubberBand(top - raw));
    samples.push([time, at]);
    if (samples.length > 8) samples.shift();
    return true;
  };

  const swallow = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
  };

  /** A drag's own click, if the browser sends one, comes before a new press. */
  const stopSwallowing = () =>
    sheet.removeEventListener("click", swallow, true);

  const release = (time: number, cancelled: boolean) => {
    if (state === "pressed") letGo();
    if (state !== "dragging") return;
    state = "idle";
    sheet.removeAttribute("data-swiping");
    // A drag that ends over a button is not a tap on it.
    sheet.addEventListener("click", swallow, { capture: true, once: true });
    window.setTimeout(stopSwallowing, 350);
    const speed = cancelled ? 0 : releaseSpeed(samples, time);
    const all = stops();
    const target = cancelled
      ? all.indexOf(rest())
      : releaseTarget(motion.y, speed, all, height(), closeShare, base);
    if (target === null) return onClose(speed);
    motion.to(all[target]!, SETTLE_MS, speed);
    onStop(target);
  };

  const controller = new AbortController();
  const { signal } = controller;
  const listen = <K extends keyof HTMLElementEventMap>(
    type: K,
    listener: (event: HTMLElementEventMap[K]) => void,
    passive = true,
  ) => sheet.addEventListener(type, listener, { passive, signal });

  // A quick tap right after a flick is a tap of its own.
  sheet.addEventListener("pointerdown", stopSwallowing, {
    capture: true,
    signal,
  });
  listen("touchstart", (event) => {
    if (event.touches.length !== 1) return release(event.timeStamp, true);
    const touch = event.touches[0]!;
    press(touch.clientX, touch.clientY, event.target as Element);
  });
  listen(
    "touchmove",
    (event) => {
      if (event.touches.length !== 1) return release(event.timeStamp, true);
      const touch = event.touches[0]!;
      if (
        !move(
          touch.clientX,
          touch.clientY,
          event.timeStamp,
          // Not ours once something inside the sheet has claimed it.
          event.cancelable && !event.defaultPrevented,
        )
      )
        return;
      event.preventDefault();
      event.stopPropagation();
    },
    false,
  );
  listen("touchend", (event) => release(event.timeStamp, false));
  listen("touchcancel", (event) => release(event.timeStamp, true));

  listen("pointerdown", (event) => {
    if (event.pointerType === "touch" || event.button !== 0) return;
    const target = event.target as Element;
    if (
      !isOnHandle(target, sheet, axis) ||
      target.closest("button, a, input, textarea, select")
    )
      return;
    sheet.setPointerCapture(event.pointerId);
    press(event.clientX, event.clientY, target);
  });
  listen("pointermove", (event) => {
    if (event.pointerType !== "touch")
      move(event.clientX, event.clientY, event.timeStamp, true);
  });
  listen("pointerup", (event) => {
    if (event.pointerType !== "touch") release(event.timeStamp, false);
  });
  listen("pointercancel", (event) => {
    if (event.pointerType !== "touch") release(event.timeStamp, true);
  });

  return () => {
    controller.abort();
    sheet.removeAttribute("data-swiping");
  };
}

/** Whether something from `target` up to `layer` can still scroll that way. */
function canScroll(target: Element | null, layer: HTMLElement, up: boolean) {
  for (
    let node = target;
    node && node !== layer.parentElement;
    node = node.parentElement
  ) {
    const room = up
      ? node.scrollTop
      : node.scrollHeight - node.clientHeight - node.scrollTop;
    if (room >= 1 && /auto|scroll/.test(getComputedStyle(node).overflowY))
      return true;
  }
  return false;
}

/** The keys that scroll a page, and whether upwards. */
const SCROLL_KEYS: Record<string, boolean | undefined> = {
  ArrowUp: true,
  PageUp: true,
  Home: true,
  ArrowDown: false,
  PageDown: false,
  End: false,
  " ": false,
};

/**
 * The same for the keyboard: a scrolling key pressed in a modal sheet scrolls
 * only what inside `layer` still can. To be called after whatever uses the key
 * itself has had it.
 */
export function holdPageKey(event: KeyboardEvent, layer: HTMLElement) {
  const scrollsUp = SCROLL_KEYS[event.key];
  const target = event.target as Element;
  if (
    scrollsUp === undefined ||
    event.defaultPrevented ||
    event.ctrlKey ||
    event.altKey ||
    event.metaKey ||
    // A menu portalled out of the sheet looks after itself.
    !layer.contains(target) ||
    // A field moves its cursor or value with these; Space presses a button.
    target.closest(
      "input, textarea, select, [contenteditable]:not([contenteditable='false'])",
    ) ||
    (event.key === " " &&
      target.closest(
        "button, summary, [role='button'], [role='checkbox'], [role='switch']",
      ))
  )
    return;
  const up = scrollsUp || (event.key === " " && event.shiftKey);
  if (!canScroll(target, layer, up)) event.preventDefault();
}

/**
 * Keeps the page behind a modal sheet still: a wheel over `layer` scrolls only
 * what inside it still can, and a finger on `layer` itself (the space around
 * the sheet) moves nothing. `touch-action` cannot do the second: on an
 * ancestor of the sheet it would stop the sheet's own lists too.
 */
export function holdPage(layer: HTMLElement) {
  const onWheel = (event: WheelEvent) => {
    if (event.ctrlKey || !event.deltaY) return;
    if (!canScroll(event.target as Element, layer, event.deltaY < 0))
      event.preventDefault();
  };
  const onTouchMove = (event: TouchEvent) => {
    if (event.target !== layer || event.touches.length !== 1 || isZoomed())
      return;
    if (event.cancelable) event.preventDefault();
  };
  layer.addEventListener("wheel", onWheel, { passive: false });
  layer.addEventListener("touchmove", onTouchMove, { passive: false });
  return () => {
    layer.removeEventListener("wheel", onWheel);
    layer.removeEventListener("touchmove", onTouchMove);
  };
}
