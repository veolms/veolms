import type {
  NoteCodeBlock as NoteCodeBlockData,
  NoteMathBlock as NoteMathBlockData,
} from "@veolms/contracts";
import { HighlightedCodeBlock } from "../../components/code/HighlightedCodeBlock";
import { useNoteIdeasLook } from "./NoteBlocksContext";
import { NoteFormula } from "./NoteFormula";
import { NoteInlineContent } from "./NoteInlineContent";
import { NOTE_CAPTION_CLASS, NOTE_CARD_CLASS } from "./noteBlockStyles";

/** Code, coloured as in the coding labs (the notes editor colours it the same). */
export function NoteCodeBlock({ block }: { block: NoteCodeBlockData }) {
  // In the ideas look code sits in the quiet frame (`quiet`).
  const ideasLook = useNoteIdeasLook();
  return (
    <figure className="my-1 min-w-0">
      <HighlightedCodeBlock
        code={block.code}
        language={block.language === "plain text" ? "text" : block.language}
        wrap={block.wrap}
        fileName={block.fileName}
        lineNumbers={block.lineNumbers}
        quiet={ideasLook}
        labColours
        className="my-0"
      />
      {block.caption.length ? (
        <figcaption className={NOTE_CAPTION_CLASS}>
          <NoteInlineContent content={block.caption} />
        </figcaption>
      ) : null}
    </figure>
  );
}

/** An equation, centred on its own line; its source while it is not drawn. */
export function NoteMathBlock({ block }: { block: NoteMathBlockData }) {
  return (
    <NoteFormula latex={block.latex} display>
      <figure className={`my-1 min-w-0 px-4 py-3 ${NOTE_CARD_CLASS}`}>
        <figcaption className="mb-1 font-mono text-[11px] tracking-wide text-(--muted) uppercase">
          LaTeX
        </figcaption>
        <pre className="overflow-x-auto font-mono text-[13px] leading-6 [scrollbar-width:thin]">
          <code>{block.latex}</code>
        </pre>
      </figure>
    </NoteFormula>
  );
}
