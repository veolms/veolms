import { useEffect, type RefObject } from "react";
import {
  findNoteHeading,
  headingIdFromHash,
  replaceNotesHash,
  revealNoteHeading,
} from "./noteLinks";

/**
 * Heading links of the notes stage:
 * - once the note is drawn, `#<heading id>` in the address scrolls to that
 *   heading (opening the toggles around it), and again when the hash changes;
 * - a click on a `#<id>` link inside `container` (the table of contents)
 *   scrolls there and puts the heading in the address without a new history
 *   entry, instead of the browser's jump.
 */
export function useNoteHeadingLinks(
  container: RefObject<HTMLElement | null>,
  noteRoot: RefObject<HTMLElement | null>,
  ready: boolean,
) {
  useEffect(() => {
    if (!ready) return;
    const revealFromHash = () => {
      const root = noteRoot.current;
      const headingId = headingIdFromHash(window.location.hash);
      return Boolean(root && headingId && revealNoteHeading(root, headingId));
    };
    // After the note's first layout, so there is somewhere to scroll to.
    // The lesson page keeps settling for a moment after that (the parts
    // below the stage, the column that scrolls on a phone, toggles sliding
    // open), and on a phone it was left at the top: the heading is put back
    // in view while the page settles, until the learner scrolls themselves.
    let settleTimer = 0;
    let settleUntil = 0;
    let settling = false;
    const stopSettling = () => {
      settling = false;
      window.clearTimeout(settleTimer);
    };
    const settle = () => {
      if (!settling || performance.now() > settleUntil) return;
      revealFromHash();
      settleTimer = window.setTimeout(settle, 300);
    };
    // A timer, not an animation frame: frames do not run in a tab opened
    // in the background, which is how a copied heading link often opens.
    const firstReveal = window.setTimeout(() => {
      if (!revealFromHash()) return;
      settling = true;
      settleUntil = performance.now() + 1500;
      settleTimer = window.setTimeout(settle, 300);
    }, 0);
    const userScrolls = ["wheel", "touchstart", "keydown", "pointerdown"];
    for (const type of userScrolls) {
      window.addEventListener(type, stopSettling, {
        capture: true,
        passive: true,
      });
    }
    window.addEventListener("hashchange", revealFromHash);
    return () => {
      window.clearTimeout(firstReveal);
      stopSettling();
      for (const type of userScrolls) {
        window.removeEventListener(type, stopSettling, { capture: true });
      }
      window.removeEventListener("hashchange", revealFromHash);
    };
  }, [noteRoot, ready]);

  useEffect(() => {
    const element = container.current;
    if (!ready || !element) return;
    const followHeadingLink = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }
      const link = (event.target as Element | null)?.closest?.("a");
      const href = link?.getAttribute("href");
      if (!link || !href?.startsWith("#") || !element.contains(link)) return;
      const headingId = headingIdFromHash(href);
      const root = noteRoot.current;
      if (!headingId || !root) return;
      if (revealNoteHeading(root, headingId, "smooth")) {
        event.preventDefault();
        replaceNotesHash(headingId);
        // What the browser's own jump would do: the next Tab starts from
        // the heading, not from the link.
        findNoteHeading(root, headingId)?.focus({ preventScroll: true });
      }
    };
    element.addEventListener("click", followHeadingLink);
    return () => element.removeEventListener("click", followHeadingLink);
  }, [container, noteRoot, ready]);
}
