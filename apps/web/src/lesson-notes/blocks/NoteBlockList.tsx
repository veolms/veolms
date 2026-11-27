import "./lesson-notes.css";
import type { NoteBlock } from "@veolms/contracts";
import { NoteCalloutBlock } from "./NoteCalloutBlock";
import { NoteCodeBlock, NoteMathBlock } from "./NoteCodeBlock";
import { NoteColumnsBlock } from "./NoteColumnsBlock";
import { NoteHeadingBlock } from "./NoteHeadingBlock";
import { NoteImageBlock } from "./NoteImageBlock";
import { NoteBookmarkBlock, NoteEmbedBlock } from "./NoteLinkBlocks";
import { NoteListBlock } from "./NoteListBlock";
import { NoteTableBlock } from "./NoteTableBlock";
import {
  NoteDividerBlock,
  NoteParagraphBlock,
  NoteQuoteBlock,
} from "./NoteTextBlocks";
import { NoteTocBlock } from "./NoteTocBlock";
import { NoteToggleBlock } from "./NoteToggleBlock";

/** One block of a note, by its type. */
export function NoteBlockView({ block }: { block: NoteBlock }) {
  switch (block.type) {
    case "paragraph":
      return <NoteParagraphBlock block={block} />;
    case "heading":
      return <NoteHeadingBlock block={block} />;
    case "bulletList":
    case "orderedList":
    case "todoList":
      return <NoteListBlock block={block} />;
    case "toggle":
      return <NoteToggleBlock block={block} />;
    case "quote":
      return <NoteQuoteBlock block={block} />;
    case "callout":
      return <NoteCalloutBlock block={block} />;
    case "divider":
      return <NoteDividerBlock />;
    case "code":
      return <NoteCodeBlock block={block} />;
    case "table":
      return <NoteTableBlock block={block} />;
    case "columns":
      return <NoteColumnsBlock block={block} />;
    case "image":
      return <NoteImageBlock block={block} />;
    case "embed":
      return <NoteEmbedBlock block={block} />;
    case "bookmark":
      return <NoteBookmarkBlock block={block} />;
    case "math":
      return <NoteMathBlock block={block} />;
    case "toc":
      return <NoteTocBlock />;
  }
}

/** A run of blocks: the whole note, or the inside of a toggle or column. */
export function NoteBlockList({
  blocks,
  className = "",
}: {
  blocks: readonly NoteBlock[];
  className?: string;
}) {
  return (
    <div className={`flex min-w-0 flex-col gap-1.5 ${className}`}>
      {blocks.map((block, index) => (
        <NoteBlockView
          key={block.type === "heading" ? block.id : index}
          block={block}
        />
      ))}
    </div>
  );
}
