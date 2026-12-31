/**
 * Marks the page while anything in it scrolls: `data-page-scrolling` on the
 * root element, so that decoration which loops for ever holds still for that
 * long (`PAUSED_WHILE_SCROLLING`).
 *
 * A scroll draws new things at every step, and each of those frames also had
 * to style the sidebar's festive animations again. On a lesson page with the
 * processor slowed down 4 times, a scroll drew 67 frames in 2 s with New
 * Year's sky moving and 160 with it still (Chrome 159, 2026-12-31).
 */

/** How long after the last scroll step the page counts as still again. */
const SCROLL_REST_MS = 200;

/** For a looping animation: it stops where it is, and goes on from there. */
export const PAUSED_WHILE_SCROLLING =
  "[:root[data-page-scrolling]_&]:[animation-play-state:paused]";

/** Starts marking `root`; returns the function that stops it. */
export function markPageScrolling(root: HTMLElement): () => void {
  let timer = 0;
  let lastScroll = 0;
  const rest = () => {
    // One timer per scroll, not one per step: it looks when the last was.
    const left = lastScroll + SCROLL_REST_MS - performance.now();
    if (left > 0) {
      timer = window.setTimeout(rest, left);
      return;
    }
    timer = 0;
    root.removeAttribute("data-page-scrolling");
  };
  const onScroll = () => {
    lastScroll = performance.now();
    if (timer) return;
    root.setAttribute("data-page-scrolling", "");
    timer = window.setTimeout(rest, SCROLL_REST_MS);
  };
  // Scroll events of an element do not bubble; they reach a capturing one.
  const options = { capture: true, passive: true } as const;
  document.addEventListener("scroll", onScroll, options);
  return () => {
    document.removeEventListener("scroll", onScroll, options);
    window.clearTimeout(timer);
    root.removeAttribute("data-page-scrolling");
  };
}
