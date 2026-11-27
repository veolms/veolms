/**
 * Addresses and scrolling for the notes stage: `?view=notes`, and
 * `#<heading id>` for one heading.
 */

/** This page's notes address, at a heading when one is given. */
export function lessonNotesUrl(headingId?: string): string {
  const url = new URL(window.location.href);
  url.searchParams.set("view", "notes");
  url.hash = headingId ? encodeURIComponent(headingId) : "";
  return url.toString();
}

/** Puts the heading in the address bar without a new history entry. */
export function replaceNotesHash(headingId: string) {
  const url = new URL(window.location.href);
  url.hash = encodeURIComponent(headingId);
  // The router's own entry state is kept, so Back still works as before.
  window.history.replaceState(window.history.state, "", url.toString());
}

export function headingIdFromHash(hash: string): string | null {
  if (!hash || hash === "#") return null;
  try {
    return decodeURIComponent(hash.slice(1));
  } catch {
    return null;
  }
}

/**
 * A heading of this note, looked up inside the note only: an app element
 * with the same id (`main`, `comments`) elsewhere on the page is never
 * taken for it.
 */
export function findNoteHeading(
  root: HTMLElement,
  headingId: string,
): HTMLElement | null {
  return root.querySelector<HTMLElement>(`[id="${CSS.escape(headingId)}"]`);
}

/**
 * Scrolls a heading of the note into view, opening every toggle it sits
 * in first (a heading inside a closed toggle has nowhere to scroll to).
 * Returns false when the note has no such heading.
 */
export function revealNoteHeading(
  root: HTMLElement,
  headingId: string,
  behavior: ScrollBehavior = "auto",
): boolean {
  const target = findNoteHeading(root, headingId);
  if (!target) return false;
  // A toggle heading is inside its own `<details>`, so following a link to
  // it opens it too. Toggles opened for a link open at once, without the
  // slide (`data-note-instant`, `lesson-notes.css`): the heading must have
  // its place before the page scrolls to it.
  let toggle = target.parentElement?.closest("details");
  while (toggle && root.contains(toggle)) {
    if (!toggle.open) {
      const opened = toggle;
      opened.dataset.noteInstant = "";
      opened.open = true;
      window.setTimeout(() => delete opened.dataset.noteInstant, 0);
    }
    toggle = toggle.parentElement?.closest("details");
  }
  const reducedMotion = window.matchMedia(
    "(prefers-reduced-motion: reduce)",
  ).matches;
  target.scrollIntoView({
    block: "start",
    behavior: reducedMotion ? "auto" : behavior,
  });
  return true;
}
