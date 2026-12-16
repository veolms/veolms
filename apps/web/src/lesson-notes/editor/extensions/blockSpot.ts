import type { NodeType, ResolvedPos } from "@tiptap/pm/model";
import { TIPTAP_NODE as N } from "@veolms/lesson-notes";

/**
 * The nearest place, going up from `$pos`, where a block of `type` can go:
 * an empty line it replaces, or the spot right after the block that holds
 * `$pos`. Null inside a table (a cell holds only text in the note format)
 * or when no level up from `$pos` takes the block.
 */
export function blockPlace(
  $pos: ResolvedPos,
  type: NodeType,
): { from: number; to: number } | null {
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    const node = $pos.node(depth);
    if (node.type.name === N.table) return null;
    const parent = $pos.node(depth - 1);
    const index = $pos.index(depth - 1);
    if (
      node.isTextblock &&
      node.type.name === N.paragraph &&
      node.content.size === 0 &&
      parent.canReplaceWith(index, index + 1, type)
    ) {
      return { from: $pos.before(depth), to: $pos.after(depth) };
    }
    if (parent.canReplaceWith(index + 1, index + 1, type)) {
      const after = $pos.after(depth);
      return { from: after, to: after };
    }
  }
  return null;
}

/**
 * Places where no block can go: a timeline event's line, an idea's
 * question, and a timeline itself (between two events, or at its edge).
 */
const NO_BLOCK_HERE = new Set<string>([
  N.timelineEvent,
  N.ideaQuestion,
  N.timeline,
]);

/**
 * Where a block put in "at the cursor" goes when the cursor's spot cannot
 * hold one: after the timeline when `$pos` is in an event's line or between
 * two events, first in the idea's body when it is in the idea's question or
 * just before it. Inserting at the cursor there would split the timeline or
 * the idea. Null: anywhere else, where inserting at the cursor is right.
 */
export function blockSpot($pos: ResolvedPos): number | null {
  const { parent } = $pos;
  if (parent.type.name === N.idea && $pos.index() === 0) {
    const question = parent.firstChild;
    return question ? $pos.start() + question.nodeSize : null;
  }
  if (!NO_BLOCK_HERE.has(parent.type.name)) return null;
  const paragraph = $pos.doc.type.schema.nodes[N.paragraph];
  if (!paragraph) return null;
  return blockPlace($pos, paragraph)?.from ?? null;
}
