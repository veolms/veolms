import type {
  NoteParagraphBlock as NoteParagraphBlockData,
  NoteQuoteBlock as NoteQuoteBlockData,
} from "@veolms/contracts";
import { NoteBlockList } from "./NoteBlockList";
import { useNoteIdeasLook } from "./NoteBlocksContext";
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

/** In Notion a line that says what the code above did starts with ➡️. */
const TAKEAWAY_MARK = /^(➡️?)\s*/u;

/**
 * A paragraph in the ideas look. A takeaway is grey and a little smaller,
 * close under its code, behind the arrow it was marked with; its inline
 * code is plain text colour. The correction under a mistake sits close
 * under it. A line after a divider (the sources) is small and grey.
 */
const IDEAS_TAKEAWAY_CLASS =
  "text-[0.95em] leading-[1.65] text-(--muted) [figure+&]:-mt-4.5 [&_code]:bg-transparent [&_code]:p-0 [&_code]:text-(--text)";
const IDEAS_PARAGRAPH_CLASS =
  "[[data-note-mistake]+&]:-mt-5 [hr+&]:text-[0.875rem] [hr+&]:leading-relaxed [hr+&]:text-(--muted)";

export function NoteParagraphBlock({
  block,
}: {
  block: NoteParagraphBlockData;
}) {
  const ideasLook = useNoteIdeasLook();
  const [first, ...rest] = block.content;
  const arrow = ideasLook && first ? TAKEAWAY_MARK.exec(first.text) : null;
  if (first && arrow) {
    return (
      <p
        data-note-takeaway=""
        className={`${NOTE_PARAGRAPH_CLASS} ${IDEAS_TAKEAWAY_CLASS}`}
      >
        <span aria-hidden="true" className="mr-2">
          {arrow[1]}
        </span>
        <NoteInlineContent
          content={[
            { ...first, text: first.text.replace(TAKEAWAY_MARK, "") },
            ...rest,
          ]}
        />
      </p>
    );
  }
  // An empty paragraph is a blank line in Notion: it keeps its height.
  return (
    <p
      className={`${NOTE_PARAGRAPH_CLASS} ${noteBlockColorClass(block.color)} ${ideasLook ? IDEAS_PARAGRAPH_CLASS : ""}`}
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
  // In the ideas look the folds' own line already ends them; a divider
  // right after it would draw a second.
  const ideasLook = useNoteIdeasLook();
  return (
    <hr
      className={`${NOTE_DIVIDER_CLASS} ${ideasLook ? "[[data-note-fold]+&]:invisible [[data-note-fold]+&]:my-0" : ""}`}
    />
  );
}
