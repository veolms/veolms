/**
 * The blocks inside a toggle, callout or column stand one under another
 * with the reader's spacing (`NoteBlockList`'s `gap-1.5`). The editable
 * part of a node view is the `div` Tiptap puts inside `NodeViewContent`.
 */
export const EDITOR_BODY_CLASS =
  "[&>div]:flex [&>div]:min-w-0 [&>div]:flex-col [&>div]:gap-1.5";

/** A block chosen as a whole (a picture, an embed) shows it is selected. */
export function selectedRing(selected: boolean): string {
  return selected
    ? "rounded-md outline-2 outline-offset-2 outline-(--accent)"
    : "";
}
