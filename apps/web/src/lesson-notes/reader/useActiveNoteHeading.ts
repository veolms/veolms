import { useEffect, useState, type RefObject } from "react";
import type { NoteHeading } from "@veolms/lesson-notes";
import { findNoteHeading } from "./noteLinks";

/** How far below the top of the screen a heading still counts as current. */
const CURRENT_LINE_PX = 120;

function isShown(element: HTMLElement): boolean {
  // A heading inside a closed toggle is not on the page to be read.
  return typeof element.checkVisibility === "function"
    ? element.checkVisibility()
    : element.getClientRects().length > 0;
}

/**
 * The heading being read: the last shown heading whose top has passed a
 * line near the top of the screen. Read on scroll of anything (the page,
 * or the lesson column that scrolls on a phone), at most once a frame.
 */
export function useActiveNoteHeading(
  noteRoot: RefObject<HTMLElement | null>,
  headings: readonly NoteHeading[],
  enabled: boolean,
): string | null {
  const [activeId, setActiveId] = useState<string | null>(null);

  useEffect(() => {
    const root = noteRoot.current;
    if (!enabled || !root || headings.length === 0) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      let current: string | null = null;
      for (const heading of headings) {
        const element = findNoteHeading(root, heading.id);
        if (!element || !isShown(element)) {
          continue;
        }
        if (element.getBoundingClientRect().top > CURRENT_LINE_PX) break;
        current = heading.id;
      }
      setActiveId(current ?? headings[0]?.id ?? null);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    measure();
    document.addEventListener("scroll", schedule, {
      capture: true,
      passive: true,
    });
    window.addEventListener("resize", schedule, { passive: true });
    root.addEventListener("toggle", schedule, true);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      document.removeEventListener("scroll", schedule, { capture: true });
      window.removeEventListener("resize", schedule);
      root.removeEventListener("toggle", schedule, true);
    };
  }, [enabled, headings, noteRoot]);

  return activeId;
}
