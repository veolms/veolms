/** The note gate: what is checked on drafted notes beyond their own shape. */
import type { DraftSource, LessonNoteDoc, NoteBlock } from "@veolms/contracts";
import {
  countWords,
  inlineText,
  NOTE_IDEA_WORD_HINT,
  notePlainText,
  walkNoteBlocks,
} from "@veolms/lesson-notes";
import type { TranscriptLine } from "../context/transcript.ts";
import type { GateIssue, GateResult } from "./gate.ts";
import { checkSources } from "./sources.ts";

export const PARAGRAPH_WORD_HINT = 80;
export const WORDS_WITHOUT_HEADING = 300;
/** How a note without headings or ideas is called in `sections`. */
export const WHOLE_NOTE = "The note";

export interface NoteSection {
  heading: string;
  source: DraftSource;
}

/** The parts a reader sees: the headings and ideas at the top of the note. */
function partsOf(doc: LessonNoteDoc): string[] {
  const parts = doc.blocks.flatMap((block) =>
    block.type === "heading"
      ? [inlineText(block.content).trim()]
      : block.type === "idea"
        ? [inlineText(block.question).trim()]
        : [],
  );
  return parts.length > 0 ? parts : [WHOLE_NOTE];
}

const wordsIn = (blocks: readonly NoteBlock[]) =>
  countWords(notePlainText({ schemaVersion: 1, blocks: [...blocks] }));

export function checkNoteDraft(
  doc: LessonNoteDoc,
  sections: readonly NoteSection[],
  transcript: readonly TranscriptLine[],
  withoutTranscript = false,
): GateResult {
  // Two parts of the same name take two sections, in order.
  const left = [...sections];
  const parts = partsOf(doc).map((heading, index) => {
    const at = left.findIndex((one) => one.heading.trim() === heading);
    const source = at < 0 ? undefined : left.splice(at, 1)[0]!.source;
    return { index, name: `The part "${heading}"`, source };
  });
  const errors: GateIssue[] = checkSources(
    parts,
    transcript,
    withoutTranscript,
  );
  const warnings: GateIssue[] = [];
  const add = (list: GateIssue[], message: string) =>
    list.push({ index: null, message });

  if (doc.blocks.length === 0)
    errors.unshift({ index: null, message: "The note is empty." });
  walkNoteBlocks(doc.blocks, (block) => {
    if (block.type === "code" && !block.language.trim())
      add(errors, `Say the language of the code "${block.code.slice(0, 40)}".`);
    if (block.type === "paragraph") {
      const words = countWords(inlineText(block.content));
      if (words > PARAGRAPH_WORD_HINT)
        add(
          warnings,
          `A paragraph has ${words} words: split it, ${PARAGRAPH_WORD_HINT} at most.`,
        );
    }
    if (block.type === "idea") {
      const words = wordsIn(block.children);
      if (words > NOTE_IDEA_WORD_HINT)
        add(
          warnings,
          `The idea "${inlineText(block.question)}" has ${words} words: ${NOTE_IDEA_WORD_HINT} read best.`,
        );
    }
  });
  if (
    !doc.blocks.some((block) => ["heading", "idea"].includes(block.type)) &&
    wordsIn(doc.blocks) > WORDS_WITHOUT_HEADING
  )
    add(warnings, "A note this long needs a heading for each part.");
  return { ok: errors.length === 0, errors, warnings };
}
