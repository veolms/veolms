import { isNoteSvg, NOTE_SVG_MAX_LENGTH } from "@veolms/contracts";
import { TIPTAP_NODE as N, type TiptapNode } from "@veolms/lesson-notes";

/** Whether a file chosen or dropped is an SVG picture. */
export function isSvgFile(file: File): boolean {
  return file.type === "image/svg+xml" || /\.svg$/i.test(file.name);
}

/**
 * Pictures other than SVG are not added by hand yet: they come in with a
 * Notion paste (stored as media by the server). This is where an upload
 * through the media route would go.
 */
export const RASTER_BY_HAND_MESSAGE =
  "Only SVG pictures can be added by hand for now. Other pictures come in with a Notion paste.";

/** An SVG file as a picture block kept inside the notes, or what is wrong with it. */
export async function svgPictureNode(
  file: File,
): Promise<{ node: TiptapNode } | { problem: string }> {
  const tooLarge = {
    problem: `${file.name} is too large: an SVG picture can have at most ${NOTE_SVG_MAX_LENGTH.toLocaleString("en")} characters.`,
  };
  // A character takes at most 4 bytes: a larger file is never read whole.
  if (file.size > NOTE_SVG_MAX_LENGTH * 4) return tooLarge;
  let svg: string;
  try {
    svg = await file.text();
  } catch {
    // The browser may fail to read a file (moved, or its access revoked).
    return { problem: `${file.name} could not be read. Try adding it again.` };
  }
  if (svg.length > NOTE_SVG_MAX_LENGTH) return tooLarge;
  if (!isNoteSvg(svg)) {
    return { problem: `${file.name} is not an SVG picture.` };
  }
  return {
    node: {
      type: N.image,
      attrs: {
        mediaId: null,
        svg,
        alt: file.name.replace(/\.svg$/i, ""),
        caption: null,
        width: 1,
        align: "center",
      },
    },
  };
}
