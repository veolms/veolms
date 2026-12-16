import type { Node as PmNode } from "@tiptap/pm/model";
import { NodeSelection, type EditorState } from "@tiptap/pm/state";
import { TIPTAP_NODE as N } from "@veolms/lesson-notes";

/** The families of blocks the settings panel has settings for. */
export type SettingsKind =
  | "text"
  | "heading"
  | "toggle"
  | "listItem"
  | "list"
  | "idea"
  | "timeline"
  | "callout"
  | "code"
  | "table"
  | "columns"
  | "picture"
  | "embed"
  | "bookmark"
  | "math"
  | "quiz"
  | "lab"
  | "plain";

/** A block around the cursor (or the chosen block) whose settings are shown. */
export interface SettingsTarget {
  kind: SettingsKind;
  pos: number;
  node: PmNode;
}

/** Chosen as a whole: the atoms, and a timeline or idea clicked on its edge. */
const SELECTED_KINDS: Record<string, SettingsKind> = {
  [N.image]: "picture",
  [N.embed]: "embed",
  [N.bookmark]: "bookmark",
  [N.math]: "math",
  [N.quiz]: "quiz",
  [N.lab]: "lab",
  [N.toc]: "plain",
  [N.horizontalRule]: "plain",
  [N.timeline]: "timeline",
  [N.idea]: "idea",
  [N.table]: "table",
  [N.columns]: "columns",
  [N.callout]: "callout",
  [N.codeBlock]: "code",
};

/** Blocks the cursor can be inside of, and their settings. */
const AROUND_KINDS: Record<string, SettingsKind> = {
  [N.codeBlock]: "code",
  [N.table]: "table",
  [N.columns]: "columns",
  [N.callout]: "callout",
  [N.timeline]: "timeline",
  [N.idea]: "idea",
  [N.bulletList]: "list",
  [N.orderedList]: "list",
  [N.taskList]: "list",
  [N.listItem]: "listItem",
  [N.taskItem]: "listItem",
};

/**
 * Where a paragraph is a block of the note, with a colour of its own (not
 * a list item's, quote's or callout's own first line, nor a table cell).
 */
const PARAGRAPH_BLOCK_PARENTS = new Set<string>([
  N.doc,
  N.column,
  N.toggle,
  N.idea,
  N.ideaDeeper,
]);
const LEADING_TEXT_PARENTS = new Set<string>([
  N.listItem,
  N.taskItem,
  N.blockquote,
  N.callout,
]);

/**
 * The text block the cursor is in, when it is a block of the note with a
 * colour of its own: a paragraph, a heading, a quote or a toggle's line.
 */
function textTarget(state: EditorState): SettingsTarget | null {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const node = $from.node(depth);
    const name = node.type.name;
    if (name === N.heading) {
      // A heading that starts a toggle is a toggle heading: its settings
      // are the heading's, with the toggle's `open`.
      return { kind: "heading", pos: $from.before(depth), node };
    }
    if (name === N.toggleSummary) {
      return {
        kind: "toggle",
        pos: $from.before(depth - 1),
        node: $from.node(depth - 1),
      };
    }
    if (name === N.blockquote) {
      return { kind: "text", pos: $from.before(depth), node };
    }
    if (name === N.paragraph) {
      const parent = $from.node(depth - 1).type.name;
      const index = $from.index(depth - 1);
      if (
        PARAGRAPH_BLOCK_PARENTS.has(parent) ||
        (LEADING_TEXT_PARENTS.has(parent) && index > 0)
      ) {
        return { kind: "text", pos: $from.before(depth), node };
      }
      // A list item's or a quote's own line: the item or quote has it.
      if (parent === N.blockquote) {
        return {
          kind: "text",
          pos: $from.before(depth - 1),
          node: $from.node(depth - 1),
        };
      }
      return null;
    }
    if (name === N.toggle) {
      return { kind: "toggle", pos: $from.before(depth), node };
    }
  }
  return null;
}

/**
 * Every block around the selection that has settings, innermost first:
 * the chosen block, the text block the cursor is in, then the blocks that
 * hold it (a list, a callout, columns, a timeline, an idea). Empty when the
 * cursor is in plain text at the top of the note.
 */
export function settingsTargets(state: EditorState): SettingsTarget[] {
  const targets: SettingsTarget[] = [];
  const seen = new Set<string>();
  const push = (target: SettingsTarget) => {
    const key = `${target.kind}@${target.pos}`;
    if (seen.has(key)) return;
    seen.add(key);
    targets.push(target);
  };
  const { selection } = state;
  if (selection instanceof NodeSelection) {
    const kind = SELECTED_KINDS[selection.node.type.name];
    if (kind) push({ kind, pos: selection.from, node: selection.node });
  }
  const text = textTarget(state);
  if (text) push(text);
  const { $from } = selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const node = $from.node(depth);
    const kind = AROUND_KINDS[node.type.name];
    if (kind) push({ kind, pos: $from.before(depth), node });
    // A toggle (or toggle heading) the cursor is deeper inside of.
    if (node.type.name === N.toggle && text?.node !== node) {
      const first = node.firstChild;
      if (first?.type.name === N.toggleSummary) {
        push({ kind: "toggle", pos: $from.before(depth), node });
      } else if (first?.type.name === N.heading) {
        push({ kind: "heading", pos: $from.before(depth) + 1, node: first });
      }
    }
  }
  return targets;
}

/** True when the cursor is in plain text: the panel then shows the outline. */
export function isPlainText(targets: SettingsTarget[]): boolean {
  return targets.every(
    (target) => target.kind === "text" && target.node.type.name === N.paragraph,
  );
}
