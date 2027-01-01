/**
 * Scrolls only the box the element lies in. `scrollIntoView` also moves the
 * app's own frame, which hides what overflows it: the whole page then sat a
 * few pixels too high and nobody could scroll it back.
 */
export function bringIntoView(element: HTMLElement, to: "center" | "nearest") {
  let box = element.parentElement;
  while (
    box &&
    box !== document.body &&
    !(
      /auto|scroll/.test(getComputedStyle(box).overflowY) &&
      box.scrollHeight > box.clientHeight
    )
  )
    box = box.parentElement;
  const own = element.getBoundingClientRect();
  const scroller = box && box !== document.body ? box : null;
  const room = scroller?.getBoundingClientRect() ?? {
    top: 0,
    bottom: window.innerHeight,
    height: window.innerHeight,
  };
  const top =
    to === "center"
      ? (own.top + own.bottom - room.top - room.bottom) / 2
      : own.top < room.top || own.height > room.height
        ? own.top - room.top
        : Math.max(0, own.bottom - room.bottom);
  (scroller ?? window).scrollBy({
    top,
    behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ? "auto"
      : "smooth",
  });
}
