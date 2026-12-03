import type { LessonNoteDoc } from "@veolms/contracts";
import { walkNoteBlocks } from "./doc.ts";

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
