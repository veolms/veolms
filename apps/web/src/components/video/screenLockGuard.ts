/**
 * Keeps every touch, click and key from the page while the screen is locked
 * (see ScreenLock.tsx), in one place instead of button by button.
 *
 * Installed before the app starts, so it runs ahead of every other listener
 * on the window: the player's keys, the subtitles' drag and the app's own
 * shortcuts listen there too, and the first listener is called first.
 */

interface LockedScreen {
  /** The Unlock button: the only thing that still answers. */
  button: () => HTMLElement | null;
  /** Something was pressed that the lock kept back. */
  onBlocked: (event: Event) => void;
}

let locked: LockedScreen | null = null;
/** Pointers, fingers and keys put down on the locked screen: they lift unseen. */
const heldBack = new Set<string>();
/** Keys put down on the Unlock button itself: the page never hears of them. */
const buttonKeys = new Set<string>();
/** The last press was kept back: so is the click it ends with. */
let clickHeldBack = false;

const STARTS = ["pointerdown", "touchstart", "mousedown"];
const MOVES = ["pointermove", "mousemove"];
const ENDS = ["pointerup", "touchend", "mouseup"];
const CLICKS = ["click", "dblclick", "contextmenu"];
const KEYS = ["keydown", "keyup", "keypress"];

/** A finger, pointer or key, named the same when it goes down and comes up. */
const pressId = (event: Event): string => {
  if (event.type.startsWith("key")) return (event as KeyboardEvent).code;
  if (event.type.startsWith("touch")) {
    return `touch ${(event as TouchEvent).changedTouches[0]?.identifier}`;
  }
  return event.type.startsWith("pointer")
    ? `pointer ${(event as PointerEvent).pointerId}`
    : "mouse";
};

const holdBack = (event: Event) => {
  event.stopImmediatePropagation();
  if (event.cancelable && event.type !== "touchstart") event.preventDefault();
};

const handle = (event: Event) => {
  const { type } = event;
  const ends = ENDS.includes(type);
  // The phone may take a finger away without an end (its own swipe from the
  // edge), and the next finger has the same number.
  if (STARTS.includes(type)) heldBack.delete(pressId(event));
  if (!locked) {
    if (type === "pointerdown") clickHeldBack = false;
    // Pressed on the locked screen, let go after a key had unlocked it.
    if (CLICKS.includes(type)) {
      if (clickHeldBack && (event as MouseEvent).detail > 0) holdBack(event);
      return;
    }
    if (type === "keydown" && !(event as KeyboardEvent).repeat) {
      heldBack.delete(pressId(event));
      buttonKeys.delete(pressId(event));
      return;
    }
    // A press that began on the locked screen ends unseen, even if the
    // screen was unlocked meanwhile. A key still held down says no more.
    const over = ends || type === "keyup";
    const unseen = over
      ? [heldBack, buttonKeys].filter((set) => set.delete(pressId(event)))
          .length > 0
      : type === "keydown" &&
        (heldBack.has(pressId(event)) || buttonKeys.has(pressId(event)));
    if (unseen) holdBack(event);
    return;
  }

  const button = locked.button();
  const onButton =
    event.target instanceof Node && Boolean(button?.contains(event.target));

  if (KEYS.includes(type)) {
    const { key, repeat } = event as KeyboardEvent;
    const id = pressId(event);
    if (type === "keydown" && !repeat) heldBack.delete(id);
    if (onButton && (key === "Enter" || key === " ") && !heldBack.has(id)) {
      // Held down, Enter would press it again and again.
      if (repeat && key === "Enter") event.preventDefault();
      // The browser presses the button; the player, which plays and pauses
      // with the same key, is not told.
      event.stopImmediatePropagation();
      if (type === "keydown") buttonKeys.add(id);
      else if (type === "keyup") buttonKeys.delete(id);
      return;
    }
    if (type === "keyup") {
      // The key's press was kept back, and moved the focus to the button:
      // its end is kept back too. One down since before the lock still ends.
      if (heldBack.delete(id)) holdBack(event);
      return;
    }
    holdBack(event);
    if (type === "keydown") {
      heldBack.add(id);
      locked.onBlocked(event);
    }
    return;
  }
  if (STARTS.includes(type)) {
    if (type === "pointerdown") clickHeldBack = !onButton;
    if (onButton) return;
    heldBack.add(pressId(event));
    holdBack(event);
    if (type === "pointerdown") locked.onBlocked(event);
    return;
  }
  if (ends) {
    // One that was down before the screen was locked still ends for the
    // gesture it began in.
    if (heldBack.delete(pressId(event))) holdBack(event);
    return;
  }
  if (CLICKS.includes(type)) {
    // `detail` is 0 for a click made with the keyboard. A tap that brought
    // the button up does not also press it.
    const pressed = (event as MouseEvent).detail > 0;
    if (onButton && !(pressed && clickHeldBack)) return;
  }
  holdBack(event);
};

/** Ends the browser's own answer to a finger: scrolling and zooming. */
const holdBackScroll = (event: Event) => holdBack(event);

export function installScreenLockGuard(): void {
  for (const type of [...STARTS, ...MOVES, ...ENDS, ...CLICKS, ...KEYS]) {
    // Every page has these, and a scroll waits for a `touchstart` that may
    // still be cancelled. While locked, `touchmove` below ends the scroll.
    const passive = type === "touchstart";
    window.addEventListener(type, handle, { capture: true, passive });
  }
}

/** Locks the screen; returns the function that unlocks it. */
export function holdBackInput(screen: LockedScreen): () => void {
  locked = screen;
  heldBack.clear();
  clickHeldBack = false;
  // Only while locked: a listener that may stop scrolling slows it down.
  const scroll = { capture: true, passive: false };
  window.addEventListener("touchmove", holdBackScroll, scroll);
  window.addEventListener("wheel", holdBackScroll, scroll);
  return () => {
    window.removeEventListener("touchmove", holdBackScroll, scroll);
    window.removeEventListener("wheel", holdBackScroll, scroll);
    if (locked === screen) locked = null;
  };
}
