import type { NoteToggleBlock as NoteToggleBlockData } from "@veolms/contracts";
import { NoteBlockList } from "./NoteBlockList";
import { NOTE_TOGGLE_SUMMARY_CLASS, NoteToggleCaret } from "./NoteHeadingBlock";
import { NoteInlineContent } from "./NoteInlineContent";
import { noteBlockColorClass } from "./noteColors";

/**
 * A toggle: the summary always shows, the rest opens below it. A native
 * `<details>`, so it opens with the keyboard and in find-in-page, and its
 * body slides open in CSS (`lesson-notes.css`).
 */
export function NoteToggleBlock({ block }: { block: NoteToggleBlockData }) {
  return (
    <details
      data-note-toggle=""
      open={block.open}
      className={noteBlockColorClass(block.color)}
    >
      <summary className={NOTE_TOGGLE_SUMMARY_CLASS}>
        <NoteToggleCaret />
        <span className="min-w-0 flex-1 break-words whitespace-pre-wrap">
          <NoteInlineContent content={block.summary} />
        </span>
      </summary>
      {block.children.length ? (
        <NoteBlockList blocks={block.children} className="pt-1 pl-8" />
      ) : null}
    </details>
  );
}
