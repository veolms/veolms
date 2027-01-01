import { useCallback, useEffect, useRef, type RefObject } from "react";

/**
 * How long the floating date stays after the list stops scrolling.
 * WhatsApp Web: 3 s from the last scroll, measured 2 Dec 2026.
 */
export const FLOATING_DAY_CHIP_MS = 3_000;

/** The floating date's own gap under the top of the list (`pt-2`). */
const PILL_TOP_PX = 8;

/**
 * WhatsApp's date at the top of a chat. The dates between days stay in
 * the list as plain separators; one more date floats over the top of the
 * list: the day of the messages there. It slides in when the chat opens
 * or the reader scrolls, and leaves `FLOATING_DAY_CHIP_MS` after the
 * scrolling stops. A scroll the page makes (a new message arriving) does
 * not bring it.
 *
 * The day separators are marked `data-day-chip`. The floating date is
 * `floatRef`; its text and `data-shown` are written here, outside React,
 * and only when they change, so scrolling never re-renders the list. It is
 * placed straight from the scroll event (which comes at most once a
 * frame), not on an animation frame: frames stop in a background tab, and
 * the date would be left showing (or hidden) when the reader is back.
 */
export function useFloatingDayChip(
  scrollRef: RefObject<HTMLElement | null>,
  contentRef: RefObject<HTMLElement | null>,
  floatRef: RefObject<HTMLElement | null>,
) {
  const shownUntilRef = useRef(0);
  const hideTimerRef = useRef<number | undefined>(undefined);

  /** Puts the day at the top of the list on the floating date. */
  const place = useCallback(() => {
    const box = scrollRef.current;
    const content = contentRef.current;
    const float = floatRef.current;
    if (!box || !content || !float) return;
    // The last day whose separator has gone up under the floating date
    // (days in order, so a binary search: a long chat has many).
    const chips = content.querySelectorAll<HTMLElement>("[data-day-chip]");
    const line = box.scrollTop + PILL_TOP_PX;
    let low = 0;
    let high = chips.length - 1;
    let day: HTMLElement | null = null;
    while (low <= high) {
      const middle = (low + high) >> 1;
      const chip = chips[middle]!;
      if (chip.offsetTop <= line) {
        day = chip;
        low = middle + 1;
      } else high = middle - 1;
    }
    const label = day?.textContent ?? "";
    const show = day !== null && Date.now() < shownUntilRef.current;
    const text = float.firstElementChild;
    if (text && label && text.textContent !== label) text.textContent = label;
    if (float.hasAttribute("data-shown") !== show) {
      float.toggleAttribute("data-shown", show);
    }
  }, [contentRef, floatRef, scrollRef]);

  /** Shows the floating date until a while from now. */
  const show = useCallback(() => {
    shownUntilRef.current = Date.now() + FLOATING_DAY_CHIP_MS;
    window.clearTimeout(hideTimerRef.current);
    hideTimerRef.current = window.setTimeout(place, FLOATING_DAY_CHIP_MS + 20);
    place();
  }, [place]);

  /** The list scrolled: shown for a while if the reader did it. */
  const onScroll = useCallback(
    (byReader: boolean) => {
      if (byReader) show();
      else place();
    },
    [place, show],
  );

  // A date shown before this effect ran (the chat opening, in a layout
  // effect) still needs its hiding: when React runs effects twice in
  // development, the first cleanup cancels the timer that would hide it.
  useEffect(() => {
    const left = shownUntilRef.current - Date.now();
    if (left > 0) {
      hideTimerRef.current = window.setTimeout(place, left + 20);
    }
    return () => window.clearTimeout(hideTimerRef.current);
  }, [place]);

  return { onScroll, place, show };
}
