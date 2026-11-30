import type { Editor } from "@tiptap/react";
import { NodeSelection, type EditorState } from "@tiptap/pm/state";
import { TIPTAP_NODE as N } from "@veolms/lesson-notes";

/** A block around the cursor whose layout the panel can change. */
export interface LayoutTarget {
  type: string;
  pos: number;
  attrs: Record<string, unknown>;
  childCount: number;
}

const LAYOUT_BLOCKS = new Set<string>([
  N.image,
  N.embed,
  N.columns,
  N.callout,
  N.codeBlock,
  N.table,
  N.toggle,
]);

const COLORED_BLOCKS = new Set<string>([
  N.heading,
  N.toggle,
  N.blockquote,
  N.listItem,
  N.taskItem,
]);

/** Where a paragraph's own colour is kept in the note (not a list item's text). */
const PARAGRAPH_COLOR_PARENTS = new Set<string>([N.doc, N.column, N.toggle]);
const LEADING_TEXT_PARENTS = new Set<string>([
  N.listItem,
  N.taskItem,
  N.blockquote,
  N.callout,
]);

/**
 * The blocks around the selection, innermost first, that have something
 * to set: layout (pictures, columns, callouts, code, tables, toggles) and
 * the one block whose colour can be set.
 */
export function layoutTargets(state: EditorState): {
  layout: LayoutTarget[];
  colored: LayoutTarget | null;
} {
  const layout: LayoutTarget[] = [];
  let colored: LayoutTarget | null = null;
  const { selection } = state;
  if (
    selection instanceof NodeSelection &&
    LAYOUT_BLOCKS.has(selection.node.type.name)
  ) {
    layout.push({
      type: selection.node.type.name,
      pos: selection.from,
      attrs: selection.node.attrs,
      childCount: selection.node.childCount,
    });
  }
  const { $from } = selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const node = $from.node(depth);
    const name = node.type.name;
    const target = {
      type: name,
      pos: $from.before(depth),
      attrs: node.attrs,
      childCount: node.childCount,
    };
    if (LAYOUT_BLOCKS.has(name)) layout.push(target);
    if (colored) continue;
    if (COLORED_BLOCKS.has(name)) {
      colored = target;
    } else if (name === N.paragraph) {
      const parent = $from.node(depth - 1).type.name;
      const index = $from.index(depth - 1);
      if (
        PARAGRAPH_COLOR_PARENTS.has(parent) ||
        (LEADING_TEXT_PARENTS.has(parent) && index > 0)
      ) {
        colored = target;
      }
    }
  }
  return { layout, colored };
}

/** Changes some attributes of the block at `pos`. */
export function setBlockAttrs(
  editor: Editor,
  pos: number,
  attrs: Record<string, unknown>,
): void {
  editor
    .chain()
    .command(({ tr }) => {
      const node = tr.doc.nodeAt(pos);
      if (!node) return false;
      tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...attrs });
      // A chosen picture stays chosen while its width is dragged.
      if (tr.selection instanceof NodeSelection && tr.selection.from === pos) {
        tr.setSelection(NodeSelection.create(tr.doc, pos));
      }
      return true;
    })
    .run();
}
