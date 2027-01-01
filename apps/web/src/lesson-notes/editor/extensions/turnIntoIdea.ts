import type { Node as PmNode } from "@tiptap/pm/model";
import type { EditorState } from "@tiptap/pm/state";
import { noteHeadingIdSchema, type NoteBlock } from "@veolms/contracts";
import {
  fromDoc,
  ideaFromHeading,
  inlineText,
  newHeadingId,
  TIPTAP_NODE as N,
  toDocWithChanges,
  walkNoteBlocks,
  type TiptapNode,
} from "@veolms/lesson-notes";

/**
 * What Turn into idea does at the cursor: the range of top-level nodes that
 * make the section and the idea that replaces them, or why it cannot.
 */
export type TurnIntoIdeaPlan =
  { from: number; to: number; idea: PmNode } | { problem: string };

/** Keeps a node's last block from being taken as the note's blank end. */
const AFTER: TiptapNode = {
  type: N.paragraph,
  content: [{ type: N.text, text: "." }],
};

/** One top-level node as note blocks, and what had to change for it. */
function nodeBlocks(node: PmNode): { blocks: NoteBlock[]; changes: string[] } {
  const { doc, changes } = toDocWithChanges({
    type: N.doc,
    content: [node.toJSON() as TiptapNode, AFTER],
  });
  return { blocks: doc.blocks.slice(0, -1), changes };
}

function isBlankLine(node: PmNode): boolean {
  return (
    node.type.name === N.paragraph &&
    node.content.size === 0 &&
    !node.attrs.color
  );
}

function problemOf(changes: readonly string[]): string {
  const list = [...new Set(changes)].join("; ");
  return `This section was left as it is: notes can't hold ${list}. Change that part first, then turn it into an idea.`;
}

/** Heading and idea ids of the top-level nodes outside `[start, end)`. */
function idsOutside(doc: PmNode, start: number, end: number): Set<string> {
  const ids = new Set<string>();
  doc.forEach((child, _offset, index) => {
    if (index >= start && index < end) return;
    const visit = (node: PmNode) => {
      const name = node.type.name;
      if ((name === N.heading || name === N.idea) && node.attrs.id) {
        ids.add(node.attrs.id as string);
      }
    };
    visit(child);
    child.descendants((node) => {
      visit(node);
      return true;
    });
  });
  return ids;
}

/**
 * The top-level heading 1 or 2 at the cursor and its section as one idea
 * (`ideaFromHeading`), changing nothing outside the section. Null when the
 * cursor is not on such a heading. A section holding something notes would
 * change to save (`toDocWithChanges`) is refused with words for the owner.
 */
export function planTurnIntoIdea(state: EditorState): TurnIntoIdeaPlan | null {
  const { $from } = state.selection;
  const { doc } = state;
  if ($from.depth !== 1 || $from.parent.type.name !== N.heading) return null;
  const start = $from.index(0);
  // Blank lines at the very end are the editor's, not the section's.
  let last = doc.childCount;
  while (last > start + 1 && isBlankLine(doc.child(last - 1))) last -= 1;

  // Each top-level node as the blocks it becomes, remembering whose they are.
  const blocks: NoteBlock[] = [];
  const owners: number[] = [];
  const changes: string[][] = [];
  for (let index = start; index < last; index += 1) {
    const converted = nodeBlocks(doc.child(index));
    changes.push(converted.changes);
    for (const block of converted.blocks) {
      blocks.push(block);
      owners.push(index);
    }
  }
  if (changes[0]!.length) return { problem: problemOf(changes[0]!) };
  const turned =
    blocks[0]?.type === "heading" ? ideaFromHeading(blocks, 0) : null;
  const idea = turned?.[0];
  if (!turned || idea?.type !== "idea") return null;

  const taken = blocks.length - (turned.length - 1);
  const end = owners[taken - 1]! + 1;
  const sectionChanges = changes.slice(0, end - start).flat();
  if (sectionChanges.length) return { problem: problemOf(sectionChanges) };
  // The section ends between two nodes, never inside one.
  if (taken < blocks.length && owners[taken] === owners[taken - 1]) return null;

  // Links to the heading keep working: the idea takes its id. An id the
  // section's blocks were given here never repeats one kept elsewhere.
  const ids = idsOutside(doc, start, end);
  const headingId = $from.parent.attrs.id as string | null;
  idea.id =
    headingId &&
    noteHeadingIdSchema.safeParse(headingId).success &&
    !ids.has(headingId)
      ? headingId
      : newHeadingId(inlineText(idea.question), ids);
  ids.add(idea.id);
  walkNoteBlocks([...idea.children, ...(idea.deeper ?? [])], (block) => {
    if (block.type !== "heading") return;
    if (ids.has(block.id)) {
      block.id = newHeadingId(inlineText(block.content), ids);
    }
    ids.add(block.id);
  });

  let node: PmNode;
  try {
    const json = fromDoc({ schemaVersion: 1, blocks: [idea] }).content?.[0];
    if (!json) return null;
    node = state.schema.nodeFromJSON(json);
    node.check();
  } catch {
    return null;
  }
  let from = 0;
  for (let index = 0; index < start; index += 1) {
    from += doc.child(index).nodeSize;
  }
  let to = from;
  for (let index = start; index < end; index += 1) {
    to += doc.child(index).nodeSize;
  }
  return { from, to, idea: node };
}
