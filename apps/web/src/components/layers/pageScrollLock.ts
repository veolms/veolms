import { useEffect } from "react";

// Pop-ups open at once, and the page's own values from before the first one.
let locks = 0;
let before = { overflow: "", overscrollBehavior: "" };

/**
 * Holds the page behind a pop-up still. Counted, so that pop-ups over each
 * other can close in any order and only the last one lets the page go.
 * Returns the release.
 */
export function lockPageScroll(): () => void {
  const root = document.documentElement.style;
  if (locks++ === 0) {
    before = {
      overflow: root.overflow,
      overscrollBehavior: root.overscrollBehavior,
    };
    root.overflow = "hidden";
    root.overscrollBehavior = "none";
  }
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    if (--locks > 0) return;
    root.overflow = before.overflow;
    root.overscrollBehavior = before.overscrollBehavior;
  };
}

/** `lockPageScroll` while `active`: for a layer that is not a modal overlay. */
export function useLockPageScroll(active = true) {
  useEffect(() => (active ? lockPageScroll() : undefined), [active]);
}
