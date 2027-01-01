/** Shared looks of the note blocks, so the reader and the editor match. */

/** The line tables, dividers and cards draw their edges with. */
export const NOTE_HAIRLINE_COLOR =
  "border-[color-mix(in_srgb,var(--text)_14%,transparent)]";

/** A quiet card: bookmarks, embeds that are links, math source. */
export const NOTE_CARD_CLASS =
  "rounded-lg bg-(--note-default-bg) ring-1 ring-inset ring-[color-mix(in_srgb,var(--text)_9%,transparent)]";

/** A caption under a picture or a code block. */
export const NOTE_CAPTION_CLASS =
  "mt-1.5 text-[0.8125rem] leading-snug text-(--muted)";

/** The text of a whole note: size, line height and colour. */
export const NOTE_ROOT_CLASS =
  "lesson-note min-w-0 text-[0.975rem] leading-7 text-(--text)";

/**
 * The text of a note drawn in the ideas look: 18 px, line height 1.8, in a
 * column of at most 40 rem. Spacing and the rest are in `lesson-notes.css`.
 */
export const NOTE_IDEAS_ROOT_CLASS =
  "lesson-note lesson-note-ideas mx-auto min-w-0 max-w-[40rem] text-[18px] leading-[1.8] text-(--text)";
