import type { LessonNoteDoc, NoteBlock } from "@veolms/contracts";
import { inlineText, walkNoteBlocks } from "./doc.ts";

/** Words an idea should stay within; a hint, never a limit. */
export const NOTE_IDEA_WORD_HINT = 35;

/** True when an idea sits at the top of the note. */
export function noteHasIdeas(doc: LessonNoteDoc): boolean {
  return doc.blocks.some((block) => block.type === "idea");
}

/** True when the note holds an idea or a timeline anywhere. */
export function noteHasIdeaBlocks(doc: LessonNoteDoc): boolean {
  let found = false;
  walkNoteBlocks(doc.blocks, (block) => {
    if (block.type === "idea" || block.type === "timeline") found = true;
  });
  return found;
}

/** The top-level ideas numbered from 1 in order, and how many there are. */
export function noteIdeaNumbers(doc: LessonNoteDoc): {
  byId: Map<string, number>;
  total: number;
} {
  const byId = new Map<string, number>();
  for (const block of doc.blocks) {
    if (block.type === "idea") byId.set(block.id, byId.size + 1);
  }
  return { byId, total: byId.size };
}

/** The words of a text: runs of non-whitespace. */
export function countWords(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

/** Heading 2 texts that start the end parts of a note; they end a section. */
const END_PART_TEXTS = new Set([
  "recap",
  "check yourself",
  "mistakes",
  "practice",
]);

function startsEndPart(block: NoteBlock): boolean {
  return (
    block.type === "heading" &&
    block.level === 2 &&
    END_PART_TEXTS.has(inlineText(block.content).trim().toLowerCase())
  );
}

/**
 * Turns the heading at `index` (level 1 or 2, not a toggle heading) and the
 * section under it into an idea. Returns the whole new top-level list, or
 * null when the block does not qualify. The input is never changed.
 */
export function ideaFromHeading(
  blocks: readonly NoteBlock[],
  index: number,
): NoteBlock[] | null {
  const heading = blocks[index];
  if (
    !heading ||
    heading.type !== "heading" ||
    heading.toggle ||
    heading.level === 3
  ) {
    return null;
  }
  let end = index + 1;
  while (end < blocks.length) {
    const next = blocks[end]!;
    if (next.type === "idea") break;
    if (next.type === "heading" && next.level <= heading.level) break;
    if (startsEndPart(next)) break;
    end += 1;
  }
  const taken = structuredClone(blocks.slice(index + 1, end));
  let deeper: NoteBlock[] | undefined;
  const last = taken[taken.length - 1];
  if (
    last?.type === "toggle" &&
    last.children.length > 0 &&
    inlineText(last.summary).trim().toLowerCase() === "go deeper"
  ) {
    deeper = last.children;
    taken.pop();
  }
  const children: NoteBlock[] =
    taken.length > 0 ? taken : [{ type: "paragraph", content: [] }];
  const idea: NoteBlock = {
    type: "idea",
    id: heading.id,
    question: structuredClone(heading.content),
    children,
    ...(deeper ? { deeper } : {}),
  };
  return [
    ...structuredClone(blocks.slice(0, index)),
    idea,
    ...structuredClone(blocks.slice(end)),
  ];
}
