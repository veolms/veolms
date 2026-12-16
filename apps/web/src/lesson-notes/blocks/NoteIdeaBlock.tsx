import type { NoteIdeaBlock as NoteIdeaBlockData } from "@veolms/contracts";
import { inlineText } from "@veolms/lesson-notes";
import { NoteBlockList } from "./NoteBlockList";
import { useNoteBlocksEnvironment } from "./NoteBlocksContext";
import { NOTE_TOGGLE_SUMMARY_CLASS, NoteToggleCaret } from "./NoteHeadingBlock";
import { NoteInlineContent } from "./NoteInlineContent";

/**
 * One idea of a one-idea note: "n of N", the learner's question, the blocks
 * that answer it, then the closed "Go deeper" fold. Sizes and gaps are in
 * `lesson-notes.css` (`[data-note-idea]`).
 */
export function NoteIdeaBlock({ block }: { block: NoteIdeaBlockData }) {
  const { ideas, renderHeadingAction, headingIdPrefix } =
    useNoteBlocksEnvironment();
  const number = ideas?.byId.get(block.id);
  // As in `NoteHeadingBlock`: the action sits beside the question, not in it.
  const action = renderHeadingAction?.({
    id: block.id,
    text: inlineText(block.question).trim(),
  });
  return (
    <section
      data-note-idea=""
      // After a Go deeper fold the next idea sits twice as far (80px, not
      // 40px), so each idea reads as its own. The last idea adds none.
      className={`flex min-w-0 flex-col ${block.deeper?.length ? "mb-10 last:mb-0" : ""}`}
    >
      <div>
        {number !== undefined && ideas ? (
          <p className="mb-2.5 text-[0.875rem] leading-normal font-medium text-(--muted)">
            {number} of {ideas.total}
          </p>
        ) : null}
        <div className="group/heading flex min-w-0 items-start gap-1.5">
          <h2
            id={`${headingIdPrefix ?? ""}${block.id}`}
            tabIndex={-1}
            className="min-w-0 scroll-mt-24 text-[clamp(1.5rem,4vw,1.8rem)] leading-tight font-bold tracking-tight break-words outline-none"
          >
            <NoteInlineContent content={block.question} />
          </h2>
          {action}
        </div>
      </div>
      <NoteBlockList
        blocks={block.children}
        className="lesson-note-idea-body"
      />
      {block.deeper?.length ? (
        <details data-note-toggle="">
          <summary
            className={`${NOTE_TOGGLE_SUMMARY_CLASS} w-fit items-center pr-2.5 text-[0.95rem] font-medium text-(--muted) hover:text-(--text)`}
          >
            <NoteToggleCaret />
            <span>Go deeper</span>
          </summary>
          <NoteBlockList
            blocks={block.deeper}
            className="lesson-note-fold-body"
          />
        </details>
      ) : null}
    </section>
  );
}
