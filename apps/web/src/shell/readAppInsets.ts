/** The screen's safe-area insets in CSS px, one per edge. */
export interface AppInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

const NO_INSETS: AppInsets = { top: 0, right: 0, bottom: 0, left: 0 };

let cached: AppInsets | null = null;
let listening = false;
const listeners = new Set<() => void>();

// The insets may have changed: read them again next time, and tell whoever
// follows them (`subscribeAppInsets`).
function forget() {
  cached = null;
  for (const listener of listeners) listener();
}

function listen() {
  if (listening) return;
  listening = true;
  window.addEventListener("resize", forget);
  window.visualViewport?.addEventListener("resize", forget);
  // Android Chrome changes the bottom inset when full screen ends without
  // any resize event (it reads 0 for ~0.5 s): forget now and once it settled.
  document.addEventListener("fullscreenchange", () => {
    forget();
    window.setTimeout(forget, 700);
  });
  new MutationObserver(forget).observe(document.documentElement, {
    attributeFilter: ["data-cutout-side"],
  });
}

/**
 * Calls `onChange` whenever the insets may have changed (the same moments
 * `readAppInsets` reads them again). Returns the function that stops it.
 */
export function subscribeAppInsets(onChange: () => void): () => void {
  listen();
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
  };
}

/**
 * The `--app-inset-*` tokens (`styles/base/foundation.css`) in px, for code
 * that places things against the screen's edges (the mini player). They are
 * registered lengths, so the computed value is already in px. Read once and
 * kept until the window or the visual viewport changes size, the island's
 * side changes or a full screen starts or ends (the only times the insets
 * change), so calling it on every drag frame costs nothing. 0 on every edge
 * where the browser reports no safe area (desktop).
 */
export function readAppInsets(): AppInsets {
  if (typeof window === "undefined") return NO_INSETS;
  if (cached) return cached;
  listen();
  const style = getComputedStyle(document.documentElement);
  const read = (name: string) =>
    Number.parseFloat(style.getPropertyValue(name)) || 0;
  cached = {
    top: read("--app-inset-top"),
    right: read("--app-inset-right"),
    bottom: read("--app-inset-bottom"),
    left: read("--app-inset-left"),
  };
  return cached;
}

/**
 * A margin from each screen edge for things kept on screen (menus, popups):
 * `base` plus that edge's safe-area inset, so nothing opens under the
 * iPhone's status bar, cutout or home indicator. Where every inset is 0
 * (everywhere but iPhone and iPad) it is the plain number, exactly as before.
 * In the shape Base UI's `collisionPadding` takes.
 */
export function screenEdgePadding(base: number): number | AppInsets {
  const insets = readAppInsets();
  if (!insets.top && !insets.right && !insets.bottom && !insets.left) {
    return base;
  }
  return {
    top: base + insets.top,
    right: base + insets.right,
    bottom: base + insets.bottom,
    left: base + insets.left,
  };
}

/** The part of the window a popup placed by script may use, in px. */
export interface ScreenBox {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/**
 * The window less `margin` and each edge's safe-area inset, for popups a
 * script places itself (`position: fixed` plus a clamp to the window): keep
 * the box between `left`..`right` and `top`..`bottom` and it stays clear of
 * the iPhone's status bar, cutout and home indicator, and of Android's
 * gesture bar. Where every inset is 0 (desktop) it is the plain window less
 * `margin`, exactly the clamp such code did before.
 */
export function screenBox(margin: number): ScreenBox {
  const insets = readAppInsets();
  return {
    top: margin + insets.top,
    right: window.innerWidth - margin - insets.right,
    bottom: window.innerHeight - margin - insets.bottom,
    left: margin + insets.left,
  };
}
