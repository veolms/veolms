import { CaretRightIcon as CaretRight } from "@phosphor-icons/react/CaretRight";
import type { NoteHeadingBlock as NoteHeadingBlockData } from "@veolms/contracts";
import { inlineText } from "@veolms/lesson-notes";
import { NoteBlockList } from "./NoteBlockList";
import {
  useNoteBlocksEnvironment,
  useNoteIdeasLook,
} from "./NoteBlocksContext";
import { NoteInlineContent } from "./NoteInlineContent";
import {
  IDEAS_FOLD_BODY_CLASS,
  IDEAS_FOLD_CLASS,
  IDEAS_FOLD_HEADING_CLASS,
  IDEAS_HEADING_CLASS,
  IDEAS_HEADING_SPACE,
  IdeasHeadingIcon,
  ideasFoldCount,
} from "./ideasLookHeadings";
import { noteBlockColorClass } from "./noteColors";

// A note's largest heading sits under the lesson's own title, so the note's
// levels 1 to 3 are the page's h2 to h4.
const HEADING_TAG = { 1: "h2", 2: "h3", 3: "h4" } as const;

/** The look of a heading, by level (the editor uses the same). */
export const NOTE_HEADING_CLASS = {
  1: "text-[1.6rem] leading-tight font-bold tracking-tight",
  2: "text-[1.3rem] leading-snug font-semibold tracking-tight",
  3: "text-[1.1rem] leading-snug font-semibold",
} as const;

/** Space above a heading, by level; none when it opens the note. */
export const NOTE_HEADING_SPACE = {
  1: "mt-7 first:mt-0",
  2: "mt-5 first:mt-0",
  3: "mt-4 first:mt-0",
} as const;

/** The caret of a toggle or a toggle heading; it turns as it opens. */
export function NoteToggleCaret() {
  return (
    <span
      aria-hidden="true"
      className="grid size-7 shrink-0 place-items-center rounded-md text-(--muted) transition-colors group-hover/toggle-summary:bg-(--hover) group-hover/toggle-summary:text-(--text)"
    >
      <CaretRight
        size={14}
        weight="bold"
        className="motion-safe:transition-transform motion-safe:duration-200 [:where([data-note-toggle][open])>summary_&]:rotate-90"
      />
    </span>
  );
}

/** The summary row of a toggle: no browser marker, the caret instead. */
export const NOTE_TOGGLE_SUMMARY_CLASS =
  "group/toggle-summary flex cursor-pointer list-none items-start gap-1 rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) [&::-webkit-details-marker]:hidden";

export function NoteHeadingBlock({ block }: { block: NoteHeadingBlockData }) {
  const { renderHeadingAction, headingIdPrefix } = useNoteBlocksEnvironment();
  const ideasLook = useNoteIdeasLook();
  const Tag = HEADING_TAG[block.level];
  const text = inlineText(block.content).trim();
  // The action (copy link) sits beside the heading, not in it: inside, it
  // would become part of the heading's name for a screen reader.
  const action = renderHeadingAction?.({ id: block.id, text });
  const headingClass = !ideasLook
    ? NOTE_HEADING_CLASS[block.level]
    : block.toggle
      ? IDEAS_FOLD_HEADING_CLASS
      : IDEAS_HEADING_CLASS[block.level];
  const headingSpace = ideasLook
    ? IDEAS_HEADING_SPACE[block.level]
    : NOTE_HEADING_SPACE[block.level];
  const heading = (
    <div
      className={`group/heading flex min-w-0 items-start gap-1.5 ${block.toggle ? "flex-1" : headingSpace}`}
    >
      <Tag
        id={`${headingIdPrefix ?? ""}${block.id}`}
        // Focusable from script only: a heading link moves focus here.
        tabIndex={-1}
        className={`min-w-0 scroll-mt-24 break-words outline-none ${headingClass} ${noteBlockColorClass(block.color)}`}
      >
        {ideasLook && !block.toggle ? (
          <IdeasHeadingIcon text={text} fold={false} />
        ) : null}
        <NoteInlineContent content={block.content} />
      </Tag>
      {action}
    </div>
  );
  if (!block.toggle) return heading;

  if (ideasLook) {
    // One row of the folds at the end of a note: caret, icon, name, and on
    // the right how much it holds.
    const count = ideasFoldCount(text, block.children);
    return (
      <details
        data-note-toggle=""
        data-note-fold=""
        open={block.open ?? false}
        className={IDEAS_FOLD_CLASS}
      >
        <summary
          className={`${NOTE_TOGGLE_SUMMARY_CLASS} items-center gap-2.5 py-4`}
        >
          <NoteToggleCaret />
          <IdeasHeadingIcon text={text} fold />
          {heading}
          {count ? (
            <span className="ml-auto shrink-0 pl-3 text-[0.9rem] text-(--muted)">
              {count}
            </span>
          ) : null}
        </summary>
        {block.children?.length ? (
          <NoteBlockList
            blocks={block.children}
            className={IDEAS_FOLD_BODY_CLASS}
          />
        ) : null}
      </details>
    );
  }

  return (
    <details
      data-note-toggle=""
      open={block.open ?? false}
      className={NOTE_HEADING_SPACE[block.level]}
    >
      <summary className={NOTE_TOGGLE_SUMMARY_CLASS}>
        <NoteToggleCaret />
        {heading}
      </summary>
      {block.children?.length ? (
        <NoteBlockList blocks={block.children} className="pt-1.5 pl-8" />
      ) : null}
    </details>
  );
}
