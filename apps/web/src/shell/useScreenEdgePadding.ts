import { useSyncExternalStore } from "react";
import { readAppInsets, screenEdgePadding } from "./readAppInsets";

// The insets change when the window or the visual viewport changes size
// (rotating the phone) and when the Dynamic Island's side changes.
function subscribe(onChange: () => void): () => void {
  window.addEventListener("resize", onChange);
  window.visualViewport?.addEventListener("resize", onChange);
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributeFilter: ["data-cutout-side"],
  });
  return () => {
    window.removeEventListener("resize", onChange);
    window.visualViewport?.removeEventListener("resize", onChange);
    observer.disconnect();
  };
}

function insetsKey(): string {
  const { top, right, bottom, left } = readAppInsets();
  return `${top} ${right} ${bottom} ${left}`;
}

/**
 * `screenEdgePadding(base)` that follows the insets: a component using it
 * renders again when the phone is turned, so a menu opened afterwards keeps
 * clear of the island on its new side, not the old one. The plain number
 * where every inset is 0 (desktop), exactly as before.
 */
export function useScreenEdgePadding(base: number) {
  useSyncExternalStore(subscribe, insetsKey, () => "0 0 0 0");
  return screenEdgePadding(base);
}
