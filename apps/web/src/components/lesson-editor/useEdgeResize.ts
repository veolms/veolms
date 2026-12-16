import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";

export interface EdgeResizeOptions {
  /** Where the width is kept (localStorage). */
  storageKey: string;
  /** The grip's name, e.g. "Resize Quiz settings". */
  label: string;
  min: number;
  /** The widest it may be now (it can follow the window). */
  max: () => number;
  /** The width before any resize, and after a reset. */
  defaultWidth: () => number;
  /** How far one arrow key moves it, in px. */
  step?: number;
}

export interface EdgeResizeGripProps {
  role: "separator";
  "aria-orientation": "vertical";
  "aria-valuemin": number;
  "aria-valuemax": number;
  "aria-valuenow": number;
  "aria-label": string;
  tabIndex: 0;
  onPointerDown: (event: PointerEvent<HTMLElement>) => void;
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
  onDoubleClick: () => void;
}

// Widths storage refused to keep, by key, so each still holds until the
// page is left.
const refused = new Map<string, number | null>();

function readStored(key: string): number | null {
  if (typeof window === "undefined") return null;
  if (refused.has(key)) return refused.get(key) ?? null;
  try {
    const value = Number(window.localStorage.getItem(key));
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

function store(key: string, value: number | null) {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, String(value));
    refused.delete(key);
  } catch {
    // Storage refused: the width still holds until the page is left.
    refused.set(key, value);
  }
}

/** At least `min`, at most `max`; `max` wins when the room is too small. */
function clamp(value: number, min: number, max: number) {
  return Math.round(Math.min(Math.max(value, min), max));
}

/**
 * The width of a panel anchored to the right, set from a grip on its left
 * edge: dragged (left grows it), or from the keyboard when the grip has
 * focus (Arrow Left grows and Arrow Right shrinks by `step`, Home is the
 * narrowest, End the widest, Enter and a double-click go back to the
 * default). The width is remembered in localStorage and fitted again into
 * `[min, max()]` on every render and whenever the window is resized, so a
 * width kept from a wider window never overflows a narrower one.
 */
export function useEdgeResize({
  storageKey,
  label,
  min,
  max,
  defaultWidth,
  step = 16,
}: EdgeResizeOptions) {
  // What the person chose; null until they do (the default then follows
  // the window).
  const [chosen, setChosen] = useState<number | null>(() =>
    readStored(storageKey),
  );
  // A new key (a page keeping one width per part): read that key's width.
  const [readKey, setReadKey] = useState(storageKey);
  if (readKey !== storageKey) {
    setReadKey(storageKey);
    setChosen(readStored(storageKey));
  }
  const [resizing, setResizing] = useState(false);
  // A window resize changes max() and defaultWidth(): draw again.
  const [, setWindowSize] = useState(0);
  useEffect(() => {
    const onResize = () => setWindowSize(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const highest = max();
  const width = clamp(chosen ?? defaultWidth(), min, highest);

  const choose = (next: number) => {
    const value = clamp(next, min, max());
    setChosen(value);
    store(storageKey, value);
  };
  const reset = () => {
    setChosen(null);
    store(storageKey, null);
  };

  // The drag in progress: where it started, so the grip stays under the
  // pointer wherever on it the press was.
  const drag = useRef<{ x: number; width: number; last: number } | null>(null);
  // Ends a drag the panel is taken away in the middle of, or whose part
  // changes under it (the drag belongs to the part it started on).
  const endDrag = useRef<(() => void) | null>(null);
  useEffect(() => () => endDrag.current?.(), [storageKey]);

  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const grip = event.currentTarget;
    grip.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, width, last: width };
    setResizing(true);
    const root = document.documentElement;
    const cursor = root.style.cursor;
    const select = root.style.userSelect;
    root.style.cursor = "col-resize";
    root.style.userSelect = "none";

    const onMove = (move: globalThis.PointerEvent) => {
      const start = drag.current;
      if (!start) return;
      const next = clamp(start.width + (start.x - move.clientX), min, max());
      if (next === start.last) return;
      start.last = next;
      setChosen(next);
    };
    const onEnd = () => {
      endDrag.current = null;
      const start = drag.current;
      drag.current = null;
      setResizing(false);
      root.style.cursor = cursor;
      root.style.userSelect = select;
      grip.removeEventListener("pointermove", onMove);
      grip.removeEventListener("pointerup", onEnd);
      grip.removeEventListener("pointercancel", onEnd);
      grip.removeEventListener("lostpointercapture", onEnd);
      // Kept only when it moved: a plain click leaves the width following
      // the window.
      if (start && start.last !== start.width) store(storageKey, start.last);
    };
    grip.addEventListener("pointermove", onMove);
    grip.addEventListener("pointerup", onEnd);
    grip.addEventListener("pointercancel", onEnd);
    // Capture lost another way (the grip taken out, the window left):
    // the drag ends as on pointerup.
    grip.addEventListener("lostpointercapture", onEnd);
    endDrag.current = onEnd;
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    let next: number | null = null;
    if (event.key === "ArrowLeft") next = width + step;
    else if (event.key === "ArrowRight") next = width - step;
    else if (event.key === "Home") next = min;
    else if (event.key === "End") next = highest;
    else if (event.key === "Enter") {
      event.preventDefault();
      reset();
      return;
    }
    if (next === null) return;
    event.preventDefault();
    choose(next);
  };

  const gripProps: EdgeResizeGripProps = {
    role: "separator",
    "aria-orientation": "vertical",
    // When the room is narrower than `min`, the width is `max()`: the range
    // reported then ends there too.
    "aria-valuemin": Math.min(min, highest),
    "aria-valuemax": highest,
    "aria-valuenow": width,
    "aria-label": label,
    tabIndex: 0,
    onPointerDown,
    onKeyDown,
    onDoubleClick: reset,
  };

  return { width, reset, resizing, gripProps };
}
