import type {
  NoteParagraphBlock as NoteParagraphBlockData,
  NoteQuoteBlock as NoteQuoteBlockData,
} from "@veolms/contracts";
import { NoteBlockList } from "./NoteBlockList";
import { NoteInlineContent } from "./NoteInlineContent";
import { noteBlockColorClass } from "./noteColors";
import { NOTE_HAIRLINE_COLOR } from "./noteBlockStyles";

export function NoteParagraphBlock({
  block,
}: {
  block: NoteParagraphBlockData;
}) {
  // An empty paragraph is a blank line in Notion: it keeps its height.
  return (
    <p
      className={`min-h-7 break-words whitespace-pre-wrap ${noteBlockColorClass(block.color)}`}
    >
      <NoteInlineContent content={block.content} />
    </p>
  );
}

export function NoteQuoteBlock({ block }: { block: NoteQuoteBlockData }) {
  return (
    <blockquote
      className={`border-l-[3px] border-current py-0.5 pl-4 text-[1.05em] ${noteBlockColorClass(block.color)}`}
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
  return <hr className={`my-3 border-0 border-t ${NOTE_HAIRLINE_COLOR}`} />;
}
