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
/** Pointers and fingers put down on the locked screen: they lift unseen. */
const heldBack = new Set<string>();
/** The last press was kept back: so is the click it ends with. */
let clickHeldBack = false;

const STARTS = ["pointerdown", "touchstart", "mousedown"];
const MOVES = ["pointermove", "mousemove"];
const ENDS = ["pointerup", "touchend", "mouseup"];
const CLICKS = ["click", "dblclick", "contextmenu"];
const KEYS = ["keydown", "keyup", "keypress"];

/** A finger or pointer, named the same when it goes down and comes up. */
const pressId = (event: Event): string => {
  if (event.type.startsWith("touch")) {
    return `touch ${(event as TouchEvent).changedTouches[0]?.identifier}`;
  }
  return event.type.startsWith("pointer")
    ? `pointer ${(event as PointerEvent).pointerId}`
    : "mouse";
};

const holdBack = (event: Event) => {
  event.stopImmediatePropagation();
  if (event.cancelable) event.preventDefault();
};

const handle = (event: Event) => {
  const { type } = event;
  const ends = ENDS.includes(type);
  if (!locked) {
    // A press that began on the locked screen ends unseen, even if the
    // screen was unlocked meanwhile.
    if (ends && heldBack.delete(pressId(event))) holdBack(event);
    return;
  }

  const button = locked.button();
  const onButton =
    event.target instanceof Node && Boolean(button?.contains(event.target));

  if (KEYS.includes(type)) {
    const { key } = event as KeyboardEvent;
    if (onButton && (key === "Enter" || key === " ")) return;
    holdBack(event);
    if (type === "keydown") locked.onBlocked(event);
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
    window.addEventListener(type, handle, { capture: true, passive: false });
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
