import { getApplicationScrollElement } from "../../shell/applicationScroll";

/**
 * Set on the video's anchor on a phone once a linked comment is shown: the
 * video then stays at the top (see `LessonPlayerSlot`), as a shortened one
 * does, instead of scrolling away with the page.
 */
const PLAYER_HELD_ATTRIBUTE = "data-learning-player-held";

export function releaseHeldPlayer(): void {
  document
    .querySelector(`[${PLAYER_HELD_ATTRIBUTE}]`)
    ?.removeAttribute(PLAYER_HELD_ATTRIBUTE);
}

/** What a visitor does that makes the page theirs to place. */
const INTERACTIONS = ["wheel", "touchstart", "keydown", "pointerdown"] as const;

/** Notes whether the visitor has scrolled, tapped or typed from now on. */
export function watchVisitor(): { hasActed: () => boolean; stop: () => void } {
  let acted = false;
  const stop = () => {
    for (const name of INTERACTIONS) {
      window.removeEventListener(name, note, true);
    }
  };
  const note = () => {
    acted = true;
    stop();
  };
  for (const name of INTERACTIONS) {
    window.addEventListener(name, note, { capture: true, passive: true });
  }
  return { hasActed: () => acted, stop };
}

/** The holds still looking; the video stays held after the last has ended. */
let looking = 0;
export const isKeepingEntryCentered = () => looking > 0;

/**
 * Brings a discussion entry into view at once (the middle of the screen; on a
 * phone, scrolled no further than shows it under the video) and keeps it
 * there while the page settles. The list is virtualized and the lesson above
 * it is still loading, so the first jump lands on a layout that then grows.
 * It runs for `checks` looks at the page (150ms apart) and gives up as soon
 * as the visitor scrolls, taps or types.
 *
 * `preferredId` is held instead once it is on the page: a reply the link
 * points at, which arrives after the comment around it.
 */
export function keepEntryCentered(
  elementId: string,
  checks: number,
  preferredId?: string | null,
): { stop: () => void; isRunning: () => boolean } {
  let timer: number | undefined;
  let remaining = checks;
  let running = true;
  let lastAim = Number.NEGATIVE_INFINITY;
  let lastTop = Number.NaN;
  // On a phone the lesson column is what scrolls, under the video. It scrolls
  // only as far as shows the entry: not at all for one already in sight, and
  // up to the video only for one too long for the room left. One smooth
  // scroll, aimed again only as the page grows or if it stops short: jumping
  // at every look blinked, and `scrollIntoView` took the video off screen.
  const placeOnPhone = (column: HTMLElement, target: HTMLElement) => {
    const slot = column.querySelector<HTMLElement>(
      ".learning-workspace__player-wrap",
    );
    const anchor = slot?.querySelector("[data-learning-player-anchor]");
    // Not a video so tall that nothing is left to read under it.
    if (anchor && slot!.offsetHeight < column.clientHeight / 2) {
      anchor.setAttribute(PLAYER_HELD_ATTRIBUTE, "");
    }
    const videoHeight =
      slot && getComputedStyle(slot).position === "sticky"
        ? slot.offsetHeight
        : 0;
    const top = column.scrollTop;
    const columnRect = column.getBoundingClientRect();
    // The room the entry can be read in: under the video, and above the
    // writing box that lies over the foot of the column.
    const roomTop = columnRect.top + videoHeight;
    const composerTops = Array.from(
      document.querySelectorAll("[data-learning-mobile-composer-surface]"),
      (composer) => composer.getBoundingClientRect(),
    )
      .filter((rect) => rect.height > 0 && rect.top > roomTop)
      .map((rect) => rect.top);
    const roomBottom = Math.min(columnRect.bottom, ...composerTops);
    const rect = target.getBoundingClientRect();
    const move =
      rect.top < roomTop
        ? rect.top - roomTop - 16
        : rect.bottom > roomBottom
          ? Math.min(rect.bottom - roomBottom + 16, rect.top - roomTop - 16)
          : 0;
    const aim = Math.max(
      0,
      Math.min(column.scrollHeight - column.clientHeight, top + move),
    );
    if (
      Math.abs(aim - top) > 12 &&
      (Math.abs(aim - lastAim) > 12 || top === lastTop)
    ) {
      column.scrollTo({
        top: aim,
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "auto"
          : "smooth",
      });
    }
    lastAim = aim;
    lastTop = top;
  };
  looking += 1;
  const stop = () => {
    if (running) looking -= 1;
    running = false;
    window.clearTimeout(timer);
    for (const name of INTERACTIONS) {
      window.removeEventListener(name, stop, true);
    }
  };
  const check = () => {
    const target =
      (preferredId ? document.getElementById(preferredId) : null) ??
      document.getElementById(elementId);
    const phoneColumn = window.matchMedia("(max-width: 640px)").matches
      ? document.querySelector<HTMLElement>(
          ".learning-workspace__lesson-column",
        )
      : null;
    if (target && phoneColumn) {
      placeOnPhone(phoneColumn, target);
    } else if (target) {
      const rect = target.getBoundingClientRect();
      // Where the video stays at the top of the page, the middle of the
      // screen is partly behind it: the entry goes just below the video.
      const playerSlot = document.querySelector<HTMLElement>(
        ".learning-workspace__player-wrap",
      );
      const scroller = getApplicationScrollElement();
      if (
        playerSlot &&
        scroller &&
        getComputedStyle(playerSlot).position === "sticky"
      ) {
        const wantedTop =
          scroller.getBoundingClientRect().top + playerSlot.offsetHeight + 16;
        const offset = rect.top - wantedTop;
        if (Math.abs(offset) > 12) {
          scroller.scrollBy({ top: offset, behavior: "auto" });
        }
      } else {
        const offCenter = rect.top + rect.height / 2 - window.innerHeight / 2;
        if (Math.abs(offCenter) > 24) {
          target.scrollIntoView({ behavior: "auto", block: "center" });
        }
      }
    }
    remaining -= 1;
    if (remaining > 0) timer = window.setTimeout(check, 150);
    else stop();
  };
  for (const name of INTERACTIONS) {
    window.addEventListener(name, stop, { capture: true, passive: true });
  }
  check();
  return { stop, isRunning: () => running };
}
