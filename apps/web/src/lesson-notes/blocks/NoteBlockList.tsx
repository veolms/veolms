import "./lesson-notes.css";
import type { NoteBlock, NoteLabBlock, NoteQuizBlock } from "@veolms/contracts";
import { LESSON_NOTE_MAX_DEPTH } from "@veolms/lesson-notes";
import { createContext, useContext } from "react";
import { useNoteBlocksEnvironment } from "./NoteBlocksContext";
import { NoteCalloutBlock } from "./NoteCalloutBlock";
import { NoteCodeBlock, NoteMathBlock } from "./NoteCodeBlock";
import { NoteColumnsBlock } from "./NoteColumnsBlock";
import { NoteHeadingBlock } from "./NoteHeadingBlock";
import { NoteIdeaBlock } from "./NoteIdeaBlock";
import { NoteImageBlock } from "./NoteImageBlock";
import { NoteBookmarkBlock, NoteEmbedBlock } from "./NoteLinkBlocks";
import { NoteListBlock } from "./NoteListBlock";
import { NoteTableBlock } from "./NoteTableBlock";
import {
  NoteDividerBlock,
  NoteParagraphBlock,
  NoteQuoteBlock,
} from "./NoteTextBlocks";
import { NoteTimelineBlock } from "./NoteTimelineBlock";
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
    case "quiz":
    case "lab":
      return <NoteLinkBlockView block={block} />;
    case "idea":
      return <NoteIdeaBlock block={block} />;
    case "timeline":
      return <NoteTimelineBlock block={block} />;
  }
}

/** A quiz or lab: drawn by whoever shows the note, or left out. */
function NoteLinkBlockView({ block }: { block: NoteQuizBlock | NoteLabBlock }) {
  const { renderLinkBlock } = useNoteBlocksEnvironment();
  return renderLinkBlock?.(block) ?? null;
}

/** How many runs of blocks this one sits inside. */
const NoteDepthContext = createContext(0);

/** A run of blocks: the whole note, or the inside of a toggle or column. */
export function NoteBlockList({
  blocks,
  className = "",
}: {
  blocks: readonly NoteBlock[];
  className?: string;
}) {
  const depth = useContext(NoteDepthContext);
  const { ideas } = useNoteBlocksEnvironment();
  // A saved note is never this deep (the server refuses it), but a note
  // nested thousands deep would overflow the stack while it is drawn.
  if (depth >= LESSON_NOTE_MAX_DEPTH) return null;
  return (
    <NoteDepthContext.Provider value={depth + 1}>
      <div
        className={`flex min-w-0 flex-col gap-1.5 ${depth === 0 && ideas ? "lesson-note-ideas-list" : ""} ${className}`}
      >
        {blocks.map((block, index) => (
          <NoteBlockView
            key={block.type === "heading" ? block.id : index}
            block={block}
          />
        ))}
      </div>
    </NoteDepthContext.Provider>
  );
}
