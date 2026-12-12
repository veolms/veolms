/** One picture of a note, as the picture viewer shows it. */
export interface NotePicture {
  /** The address the note already loaded (a `data:` SVG or a media link). */
  src: string;
  /** Its alt text, or its caption when it has none. */
  name: string;
  caption: string;
  /** Width over height, as drawn in the note. */
  ratio: number;
  /** A photo is never drawn wider than its own pixels; an SVG has no limit. */
  maxWidth: number | null;
  /** The note's button for it: focus goes back there once the viewer closes. */
  trigger: HTMLElement;
}

/** Marks a note picture's button (see `NoteImageBlock`). */
export const NOTE_PICTURE_ATTRIBUTE = "data-note-picture";

/**
 * The note's pictures in reading order, taken from what is drawn: only
 * those shown and already loaded, so the viewer never fetches an address
 * twice. A picture in a closed fold ("Go deeper", a toggle), or one still
 * loading, is left out.
 */
export function collectNotePictures(root: HTMLElement): NotePicture[] {
  const pictures: NotePicture[] = [];
  for (const trigger of root.querySelectorAll<HTMLElement>(
    `[${NOTE_PICTURE_ATTRIBUTE}]`,
  )) {
    // Hidden in a closed fold: not offered (focus could not come back to it).
    if (trigger.closest("details:not([open])")) continue;
    const image = trigger.querySelector("img");
    if (!image?.complete || image.naturalWidth === 0) continue;
    const box = image.getBoundingClientRect();
    const ratio =
      box.width > 0 && box.height > 0
        ? box.width / box.height
        : image.naturalWidth / image.naturalHeight;
    const svg = image.currentSrc.startsWith("data:image/svg+xml");
    pictures.push({
      src: image.currentSrc || image.src,
      name: image.alt,
      caption:
        trigger.closest("figure")?.querySelector("figcaption")?.textContent ??
        "",
      ratio,
      maxWidth: svg ? null : image.naturalWidth,
      trigger,
    });
  }
  return pictures;
}
