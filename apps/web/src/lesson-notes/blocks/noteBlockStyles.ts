/** Shared looks of the note blocks, so the reader and the editor match. */

/** The line tables, dividers and cards draw their edges with. */
export const NOTE_HAIRLINE_COLOR =
  "border-[color-mix(in_srgb,var(--text)_14%,transparent)]";

/** A quiet card: bookmarks, embeds that are links, math. */
export const NOTE_CARD_CLASS =
  "rounded-lg bg-(--note-default-bg) ring-1 ring-inset ring-[color-mix(in_srgb,var(--text)_9%,transparent)]";

/** A caption under a picture or a code block. */
export const NOTE_CAPTION_CLASS =
  "mt-1.5 text-[0.8125rem] leading-snug text-(--muted)";

/** The text of a whole note: size, line height and colour. */
export const NOTE_ROOT_CLASS =
  "lesson-note min-w-0 text-[0.975rem] leading-7 text-(--text)";
