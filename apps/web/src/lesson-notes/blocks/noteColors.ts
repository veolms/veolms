import type { NoteColor } from "@veolms/contracts";

/**
 * Tailwind classes for the note colours. The colours themselves are custom
 * properties set on `.lesson-note` (`lesson-notes.css`); the class names are
 * written out in full so Tailwind finds them.
 */
const NOTE_COLOR_CLASS: Record<NoteColor, string> = {
  default: "",
  gray: "text-(--note-gray)",
  brown: "text-(--note-brown)",
  orange: "text-(--note-orange)",
  yellow: "text-(--note-yellow)",
  green: "text-(--note-green)",
  blue: "text-(--note-blue)",
  purple: "text-(--note-purple)",
  pink: "text-(--note-pink)",
  red: "text-(--note-red)",
  default_background: "bg-(--note-default-bg)",
  gray_background: "bg-(--note-gray-bg)",
  brown_background: "bg-(--note-brown-bg)",
  orange_background: "bg-(--note-orange-bg)",
  yellow_background: "bg-(--note-yellow-bg)",
  green_background: "bg-(--note-green-bg)",
  blue_background: "bg-(--note-blue-bg)",
  purple_background: "bg-(--note-purple-bg)",
  pink_background: "bg-(--note-pink-bg)",
  red_background: "bg-(--note-red-bg)",
};

export function isNoteBackgroundColor(color: NoteColor | undefined): boolean {
  return Boolean(color?.endsWith("_background"));
}

/** The text colour or background of a colour mark or a coloured block. */
export function noteColorClass(color: NoteColor | undefined): string {
  return color ? NOTE_COLOR_CLASS[color] : "";
}

/**
 * A block's own colour. A background colour also pads the block, as Notion
 * does, so its text does not touch the tint's edge.
 */
export function noteBlockColorClass(color: NoteColor | undefined): string {
  if (!color || color === "default") return "";
  return isNoteBackgroundColor(color)
    ? `${NOTE_COLOR_CLASS[color]} rounded-md px-2 py-0.5`
    : NOTE_COLOR_CLASS[color];
}
