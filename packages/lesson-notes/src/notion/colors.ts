import { NOTE_COLORS, type NoteColor } from "@veolms/contracts";

/**
 * Notion's colour names (`blue`, `blue_background`, ...) are ours as well.
 * Older pages may use `teal`, which Notion later renamed to green.
 */
const RENAMED: Record<string, NoteColor> = {
  teal: "green",
  teal_background: "green_background",
};

/** Our colour for a Notion colour name, or undefined when there is none to keep. */
export function notionColor(value: unknown): NoteColor | undefined {
  if (typeof value !== "string") return undefined;
  if ((NOTE_COLORS as readonly string[]).includes(value)) {
    return value as NoteColor;
  }
  return RENAMED[value];
}
