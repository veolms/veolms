import type {
  NoteParagraphBlock as NoteParagraphBlockData,
  NoteQuoteBlock as NoteQuoteBlockData,
} from "@veolms/contracts";
import { NoteBlockList } from "./NoteBlockList";
import { NoteInlineContent } from "./NoteInlineContent";
import { noteBlockColorClass } from "./noteColors";
import { NOTE_HAIRLINE_COLOR } from "./noteBlockStyles";

/** A paragraph: an empty one keeps a line's height, as in Notion. */
export const NOTE_PARAGRAPH_CLASS = "min-h-7 break-words whitespace-pre-wrap";
/** A quote's bar and size. */
export const NOTE_QUOTE_CLASS =
  "border-l-[3px] border-current py-0.5 pl-4 text-[1.05em]";
/** A divider's line. */
export const NOTE_DIVIDER_CLASS = `my-3 border-0 border-t ${NOTE_HAIRLINE_COLOR}`;

export function NoteParagraphBlock({
  block,
}: {
  block: NoteParagraphBlockData;
}) {
  // An empty paragraph is a blank line in Notion: it keeps its height.
  return (
    <p
      className={`${NOTE_PARAGRAPH_CLASS} ${noteBlockColorClass(block.color)}`}
    >
      <NoteInlineContent content={block.content} />
    </p>
  );
}

export function NoteQuoteBlock({ block }: { block: NoteQuoteBlockData }) {
  return (
    <blockquote
      className={`${NOTE_QUOTE_CLASS} ${noteBlockColorClass(block.color)}`}
    >
      <p className="break-words whitespace-pre-wrap">
        <NoteInlineContent content={block.content} />
      </p>
      {block.children?.length ? (
        <NoteBlockList blocks={block.children} className="mt-1.5" />
      ) : null}
    </blockquote>
  );
}

export function NoteDividerBlock() {
  return <hr className={NOTE_DIVIDER_CLASS} />;
}
