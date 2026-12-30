import { useEffect } from "react";
import type { RefObject } from "react";
import {
  BAR_APPROACH_PX,
  CURRICULUM_HELD_EVENT,
} from "./curriculumEarlyScroll";

/**
 * Sent to the scrollport by a list that draws only the rows near the screen,
 * when the sections in the page have changed.
 */
export const CURRICULUM_WINDOW_EVENT = "veolms:curriculum-window";

const STICKY_BAR_SELECTOR = "[data-curriculum-sticky-bar]";
const OPEN_SECTION_HEADING_SELECTOR =
  '.learning-curriculum__section[data-expanded="true"] > .learning-curriculum__section-toggle';
const LESSON_LIST_SELECTOR = ".learning-curriculum__lesson-list";
/**
 * Scrolling slower than this (px per ms) when the bar comes to hold counts
 * as arriving slowly: a deliberate pull, not a flick. Only then is the
 * arrival played out (the ripple from the seam).
 */
const SLOW_ARRIVAL_PX_PER_MS = 0.8;
/**
 * How long after the learner's last wheel, finger or key a scroll still
 * counts as theirs (a finger's glide goes on after it lifts).
 */
const USER_SCROLL_WINDOW_MS = 1_000;
/**
 * Scrolling up faster than this (px per ms), the frame under a held heading
 * is not cut at all. The browser moves the list without waiting for the page
 * to be painted again: lessons that came out from under the heading were
 * still cut off by the old measure, and a flick up showed an empty panel.
 */
const UNCUT_PX_PER_MS = 0.3;
/** How long after a scroll up the exact cut is put back. */
const UP_SETTLE_MS = 120;
/** Keys that scroll the list. */
const SCROLL_KEYS = new Set([
  "ArrowUp",
  "ArrowDown",
  "PageUp",
  "PageDown",
  "Home",
  "End",
  " ",
]);

/**
 * Keeps what holds to the top of the curriculum panel in step with the
 * list as it scrolls, without rendering anything (the values are written
 * to the elements directly, in the scroll event itself, before the frame
 * is painted):
 *
 * - The bar of chips is told how near it is to holding (`--bar-stick`, 0
 *   far off to 1 held, over its last 48px of travel), for the room and the
 *   line it takes on as it arrives, and marked `data-stuck` once it holds;
 *   when it came to hold slowly (see SLOW_ARRIVAL_PX_PER_MS) it is also
 *   marked `data-collision`, for the arrival to be played out. A flick
 *   lands it in its held form with nothing played.
 * - With `stickHeadings`, the headings of open sections that hold under
 *   the bar: their lessons' frame is painted only below the heading's
 *   bottom edge (`--frame-clip-top` on the frame), so none of its sides
 *   ever shows beside the heading's corners; and over the frame's last
 *   16px (its rounded foot) the heading's bottom corners round off along
 *   the frame's own arc (`--section-foot-radius`), so the block's outline
 *   closes up into one card without a step, the heading taking over the
 *   bottom edge once the frame's has gone behind it
 *   (`--section-foot-border-width`: the edge is as wide as the sides).
 */
export function useStuckSectionHeadings(
  scrollportRef: RefObject<HTMLElement | null>,
  enabled: boolean,
  /** Whether open sections' headings hold under the bar (the setting). */
  stickHeadings: boolean,
  /** How far under the bar's foot the headings hold, in px. */
  gapBelowBar: number,
  /** How deep the frame's rounded foot is, in px. */
  footDepth: number,
  /** Anything that changes which sections are open or in the page. */
  revision: string,
) {
  useEffect(() => {
    const scrollport = scrollportRef.current;
    if (!enabled || !scrollport) return undefined;

    // Headings this has written to: only those are cleared again.
    const marked = new Set<HTMLElement>();
    const clear = (heading: HTMLElement, frame: HTMLElement | null) => {
      marked.delete(heading);
      heading.style.removeProperty("--section-foot-radius");
      heading.style.removeProperty("--section-foot-border-width");
      frame?.style.removeProperty("--frame-clip-top");
    };
    // Where each open section lies in the list (from the list's top),
    // measured again only when something changes size. Measured on every
    // scroll event, all of them, the 600-lesson list with its sections open
    // spent 3.5 ms a scroll event here at full speed (14 ms at phone speed,
    // 8 Dec 2026); now only the one or two at the line are measured.
    let places: { heading: HTMLElement; top: number; bottom: number }[] | null =
      null;
    const measurePlaces = (scrollportTop: number, scrollTop: number) =>
      [
        ...scrollport.querySelectorAll<HTMLElement>(
          OPEN_SECTION_HEADING_SELECTOR,
        ),
      ].map((heading) => {
        const bounds = heading.parentElement?.getBoundingClientRect();
        return {
          heading,
          top: bounds ? bounds.top - scrollportTop + scrollTop : 0,
          bottom: bounds ? bounds.bottom - scrollportTop + scrollTop : 0,
        };
      });
    const clearAll = () => {
      for (const heading of scrollport.querySelectorAll<HTMLElement>(
        OPEN_SECTION_HEADING_SELECTOR,
      )) {
        clear(heading, heading.nextElementSibling as HTMLElement | null);
      }
      const bar = scrollport.querySelector<HTMLElement>(STICKY_BAR_SELECTOR);
      delete bar?.dataset.stuck;
      delete bar?.dataset.collision;
      bar?.style.removeProperty("--bar-stick");
    };

    // How fast the list is scrolling, from one scroll event to the next.
    let lastScrollTop = scrollport.scrollTop;
    let lastScrollAt = 0;
    let speed = Infinity;

    // Only the learner's own scrolling plays the arrival. The list also
    // scrolls by itself (to the current lesson as the page opens, a jump),
    // and such a scroll can end slowly too: on a reload the ripple played
    // with no hand on the list at all.
    let lastUserInputAt = -Infinity;
    let scrollbarHeld = false;
    const noteUserInput = () => {
      lastUserInputAt = performance.now();
    };
    const noteKey = (event: KeyboardEvent) => {
      if (SCROLL_KEYS.has(event.key)) noteUserInput();
    };
    // A press on the scrollport itself, not on anything in it: its
    // scrollbar, held for as long as it is dragged.
    const holdScrollbar = (event: PointerEvent) => {
      if (event.target === scrollport) scrollbarHeld = true;
    };
    const releaseScrollbar = () => {
      if (!scrollbarHeld) return;
      scrollbarHeld = false;
      noteUserInput();
    };
    const scrolledByUser = () =>
      scrollbarHeld ||
      performance.now() - lastUserInputAt < USER_SCROLL_WINDOW_MS;

    let settleTimer = 0;

    // `fromScroll`: called from a scroll event, the only way the bar comes to
    // hold by the learner's hand. The first measure, a resize and a
    // transition's end measure too, and a bar found holding then (the page
    // built or opened at a lesson down the list) has not arrived at all:
    // nothing is played for it. Two such measures in a row also read as a
    // speed of zero, which looked like the slowest of arrivals.
    const update = (fromScroll = false) => {
      const now = performance.now();
      const scrollTop = scrollport.scrollTop;
      const scrollsUp = fromScroll && scrollTop < lastScrollTop;
      if (lastScrollAt) {
        const elapsed = now - lastScrollAt;
        if (elapsed > 0) {
          speed = Math.abs(scrollTop - lastScrollTop) / elapsed;
        }
      }
      lastScrollTop = scrollTop;
      lastScrollAt = now;
      window.clearTimeout(settleTimer);
      if (scrollsUp && stickHeadings) {
        settleTimer = window.setTimeout(update, UP_SETTLE_MS);
      }

      const scrollportTop = scrollport.getBoundingClientRect().top;
      const bar = scrollport.querySelector<HTMLElement>(STICKY_BAR_SELECTOR);
      if (bar) {
        // Where the bar would be if it did not hold: just under the head
        // above it, which scrolls freely.
        const head = bar.previousElementSibling;
        const naturalTop = head
          ? head.getBoundingClientRect().bottom - scrollportTop
          : bar.getBoundingClientRect().top - scrollportTop;
        const stick = Math.min(
          1,
          Math.max(0, 1 - naturalTop / BAR_APPROACH_PX),
        );
        bar.style.setProperty("--bar-stick", stick.toFixed(3));
        if (stick >= 1) {
          // The moment it comes to hold decides whether the arrival is
          // played: only a slow one is. (On first measure, or after a jump
          // to a place where it already holds, nothing is played.)
          if (!("stuck" in bar.dataset)) {
            bar.dataset.stuck = "";
            if (
              fromScroll &&
              scrolledByUser() &&
              speed < SLOW_ARRIVAL_PX_PER_MS
            ) {
              bar.dataset.collision = "";
            }
          }
        } else {
          delete bar.dataset.stuck;
          delete bar.dataset.collision;
        }
      }
      if (!stickHeadings) return;

      // Headings hold a little under the bar's foot (wherever that stands
      // once the bar is stuck: it grows into the two buttons by then). A
      // heading on its way out keeps its foot until it has passed behind the
      // bar, not just above the line it held at: it is still in sight in
      // the room between the two.
      const hiddenAt = bar
        ? bar.getBoundingClientRect().bottom
        : scrollportTop + gapBelowBar;
      const line = hiddenAt + gapBelowBar;
      // Every heading is measured before any is written to. Measured and
      // written to in turn, the page was laid out again for each open
      // section on every scroll event.
      places ??= measurePlaces(scrollportTop, scrollTop);
      // The sections at the line by their kept places (with room to
      // spare), and any written to last time: only these are measured.
      const measured = places
        .filter(
          ({ heading, top, bottom }) =>
            marked.has(heading) ||
            (top - scrollTop + scrollportTop < line + 64 &&
              bottom - scrollTop + scrollportTop > hiddenAt - 64),
        )
        .map(({ heading }) => {
          const section = heading.parentElement;
          const frame = heading.nextElementSibling as HTMLElement | null;
          const sectionBounds = section?.getBoundingClientRect();
          // A section below the line, or passed behind the bar whole: its
          // heading holds nothing, whatever its own place.
          if (
            !sectionBounds ||
            sectionBounds.top >= line - 0.5 ||
            sectionBounds.bottom <= hiddenAt
          ) {
            return { heading, frame, stuck: null };
          }
          const headingBounds = heading.getBoundingClientRect();
          if (headingBounds.bottom <= hiddenAt) {
            return { heading, frame, stuck: null };
          }
          return {
            heading,
            frame,
            stuck: {
              sectionBottom: sectionBounds.bottom,
              headingBottom: headingBounds.bottom,
              headingHeight: headingBounds.height,
              frameTop: frame?.getBoundingClientRect().top ?? 0,
            },
          };
        });
      for (const { heading, frame, stuck } of measured) {
        if (!stuck) {
          if (marked.has(heading)) clear(heading, frame);
          continue;
        }
        marked.add(heading);
        // How much of the frame is still below the heading, up to the
        // depth of its foot. At the height where the heading's bottom
        // meets the foot's arc, the arc is this far in from the side; the
        // heading's corner radius matches, so the two outlines meet.
        const remaining = Math.min(
          footDepth,
          Math.max(0, stuck.sectionBottom - stuck.headingBottom),
        );
        const radius =
          footDepth -
          Math.sqrt(
            Math.max(0, 2 * footDepth * remaining - remaining * remaining),
          );
        heading.style.setProperty("--section-foot-radius", `${radius}px`);
        const borderWidth =
          remaining < 1 ? getComputedStyle(heading).borderTopWidth : "0px";
        // The edge it gains or loses moves the frame under it.
        const frameMoves =
          heading.style.getPropertyValue("--section-foot-border-width") !==
          borderWidth;
        heading.style.setProperty("--section-foot-border-width", borderWidth);
        if (frame) {
          const frameTop = frameMoves
            ? frame.getBoundingClientRect().top
            : stuck.frameTop;
          // Slower, it is cut higher up behind the heading, which hides it
          // (opaque) from its top corners down. Exact where the frame's foot
          // closes up with the heading.
          let ahead = 0;
          if (scrollsUp && remaining === footDepth) {
            ahead =
              speed > UNCUT_PX_PER_MS
                ? Infinity
                : Math.max(0, stuck.headingHeight - footDepth);
          }
          frame.style.setProperty(
            "--frame-clip-top",
            `${Math.max(0, stuck.headingBottom - ahead - frameTop)}px`,
          );
        }
      }
    };

    let frame = 0;
    const schedule = () => {
      if (!frame) {
        frame = window.requestAnimationFrame(() => {
          frame = 0;
          update();
        });
      }
    };

    clearAll();
    update();
    // From here on the bar and the headings are kept here; the head's
    // script that kept them while the page loaded stops.
    document.dispatchEvent(new Event(CURRICULUM_HELD_EVENT));
    // Scrolling is followed in the event itself, so the frame painted for
    // the scroll already has the new values; transitions can wait a frame.
    const onScroll = () => update(true);
    scrollport.addEventListener("scroll", onScroll, { passive: true });
    const onWindow = () => {
      places = null;
      update();
    };
    scrollport.addEventListener(CURRICULUM_WINDOW_EVENT, onWindow);
    scrollport.addEventListener("transitionend", schedule);
    scrollport.addEventListener("wheel", noteUserInput, { passive: true });
    scrollport.addEventListener("touchstart", noteUserInput, { passive: true });
    scrollport.addEventListener("touchmove", noteUserInput, { passive: true });
    scrollport.addEventListener("touchend", noteUserInput, { passive: true });
    scrollport.addEventListener("keydown", noteKey);
    scrollport.addEventListener("pointerdown", holdScrollbar);
    window.addEventListener("pointerup", releaseScrollbar);
    window.addEventListener("pointercancel", releaseScrollbar);
    // A change of size is followed before the frame it shows in is
    // painted: lessons above one that holds a heading growing or
    // shrinking move its frame under the heading, and a cut measured
    // before that would crop the lessons below it for a frame.
    const resizeObserver = new ResizeObserver(() => {
      places = null;
      update();
    });
    resizeObserver.observe(scrollport);
    const lessonList = scrollport.querySelector(LESSON_LIST_SELECTOR);
    if (lessonList) resizeObserver.observe(lessonList);
    for (const heading of scrollport.querySelectorAll<HTMLElement>(
      OPEN_SECTION_HEADING_SELECTOR,
    )) {
      const frame = heading.nextElementSibling;
      if (frame) resizeObserver.observe(frame);
    }
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      window.clearTimeout(settleTimer);
      scrollport.removeEventListener("scroll", onScroll);
      scrollport.removeEventListener(CURRICULUM_WINDOW_EVENT, onWindow);
      scrollport.removeEventListener("transitionend", schedule);
      scrollport.removeEventListener("wheel", noteUserInput);
      scrollport.removeEventListener("touchstart", noteUserInput);
      scrollport.removeEventListener("touchmove", noteUserInput);
      scrollport.removeEventListener("touchend", noteUserInput);
      scrollport.removeEventListener("keydown", noteKey);
      scrollport.removeEventListener("pointerdown", holdScrollbar);
      window.removeEventListener("pointerup", releaseScrollbar);
      window.removeEventListener("pointercancel", releaseScrollbar);
      resizeObserver.disconnect();
      clearAll();
    };
  }, [enabled, footDepth, gapBelowBar, revision, scrollportRef, stickHeadings]);
}
