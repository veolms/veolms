/** How far ahead of the screen something is near it. */
const NEAR_MARGIN = "600px";

let observer: IntersectionObserver | null = null;
const waiting = new Map<Element, () => void>();

/**
 * Calls `callback` once `element` comes near the screen, as the browser's
 * own `loading="lazy"` does for an <img> with an address. `scrollMargin`
 * extends the margin to the list it scrolls in where supported; elsewhere
 * it counts as near when it scrolls into view. Returns the cancel.
 */
export function whenNear(element: Element, callback: () => void): () => void {
  if (typeof IntersectionObserver === "undefined") {
    callback();
    return () => undefined;
  }
  observer ??= new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const ready = waiting.get(entry.target);
        if (!ready) continue;
        waiting.delete(entry.target);
        observer?.unobserve(entry.target);
        ready();
      }
    },
    {
      rootMargin: NEAR_MARGIN,
      scrollMargin: NEAR_MARGIN,
    } as IntersectionObserverInit,
  );
  waiting.set(element, callback);
  observer.observe(element);
  return () => {
    if (waiting.delete(element)) observer?.unobserve(element);
  };
}
