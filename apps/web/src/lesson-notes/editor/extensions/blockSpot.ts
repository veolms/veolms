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

/** Lines that hold only text and sit where no block can go beside them. */
const TEXT_ONLY_LINES = new Set<string>([N.timelineEvent, N.ideaQuestion]);

/**
 * Where a block put in "at the cursor" goes when the cursor's line cannot
 * hold one: after the timeline when `$pos` is in an event's line, first in
 * the idea's body when it is in the idea's question. Inserting at the
 * cursor there would split the timeline or the idea. Null: anywhere else,
 * where inserting at the cursor is right.
 */
export function blockSpot($pos: ResolvedPos): number | null {
  if (!TEXT_ONLY_LINES.has($pos.parent.type.name)) return null;
  const paragraph = $pos.doc.type.schema.nodes[N.paragraph];
  if (!paragraph) return null;
  return blockPlace($pos, paragraph)?.from ?? null;
}
