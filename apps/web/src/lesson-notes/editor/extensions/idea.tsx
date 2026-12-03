import { Node } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import type { Node as PmNode } from "@tiptap/pm/model";
import {
  NodeSelection,
  Plugin,
  PluginKey,
  TextSelection,
  type EditorState,
} from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { ReactNodeViewRenderer } from "@tiptap/react";
import { noteHeadingIdSchema, type NoteBlock } from "@veolms/contracts";
import {
  fromDoc,
  ideaFromHeading,
  inlineText,
  newHeadingId,
  noteHeadings,
  TIPTAP_NODE as N,
  toDoc,
  type TiptapNode,
} from "@veolms/lesson-notes";
import { NOTE_HEADING_CLASS } from "../../blocks";
import {
  checkedAttributes,
  readNoteAttrs,
  writeNoteAttrs,
} from "./clipboardAttributes";
import { IdeaDeeperView, IdeaView } from "./ideaViews";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    noteIdea: {
      /** A new idea after the current top-level block (or idea). */
      insertIdea: () => ReturnType;
      /** The top-level heading 1 or 2 at the cursor and its section, as an idea. */
      turnIntoIdea: () => ReturnType;
      /** The Go deeper fold, with an empty line, at the end of the idea. */
      addIdeaDeeper: () => ReturnType;
    };
  }
}

export const IDEA_QUESTION_PLACEHOLDER =
  "The learner's question, for example: What is a server?";
export const IDEAS_AT_TOP_MESSAGE = "Ideas sit at the top of the note";

const QUESTION_PLACEHOLDER_CLASS =
  "before:pointer-events-none before:float-left before:h-0 before:font-normal before:text-(--muted) before:content-[attr(data-placeholder)]";

/** Every heading and idea id in the document: they share one id space. */
function anchorIds(doc: PmNode): Set<string> {
  const ids = new Set<string>();
  doc.descendants((node) => {
    const name = node.type.name;
    if ((name === N.heading || name === N.idea) && node.attrs.id) {
      ids.add(node.attrs.id as string);
    }
    return name !== N.heading;
  });
  return ids;
}

/** The idea the selection is in (or that is selected), with its position. */
function ideaAround(state: EditorState): { node: PmNode; pos: number } | null {
  const { selection } = state;
  const { $from } = selection;
  if ($from.depth >= 1 && $from.node(1).type.name === N.idea) {
    return { node: $from.node(1), pos: $from.before(1) };
  }
  if (
    selection instanceof NodeSelection &&
    selection.node.type.name === N.idea
  ) {
    return { node: selection.node, pos: selection.from };
  }
  return null;
}

/**
 * What the Idea tool does at the selection: turn the top-level heading 1
 * or 2 into an idea, insert a new idea, or nothing (inside a toggle or a
 * column that is not inside an idea).
 */
export type IdeaToolSpot = "turn" | "insert" | "blocked";

export function ideaToolSpot(state: EditorState): IdeaToolSpot {
  if (ideaAround(state)) return "insert";
  const { $from } = state.selection;
  if ($from.depth === 0) return "insert";
  const top = $from.node(1);
  if (
    $from.depth === 1 &&
    top.type.name === N.heading &&
    (top.attrs.level === 1 || top.attrs.level === 2)
  ) {
    return "turn";
  }
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const name = $from.node(depth).type.name;
    if (name === N.toggle || name === N.columns || name === N.column) {
      return "blocked";
    }
  }
  return "insert";
}

/** True when the cursor is in an idea that has no Go deeper fold yet. */
export function canAddIdeaDeeper(state: EditorState): boolean {
  const idea = ideaAround(state);
  return Boolean(idea && idea.node.lastChild?.type.name !== N.ideaDeeper);
}

/** The note's top level: blocks, and ideas, which sit only here. */
export const IdeaDocument = Node.create({
  name: N.doc,
  topNode: true,
  content: `(block | ${N.idea})+`,
});

/** The learner's question, drawn as a heading 2 in the editor. */
export const NoteIdeaQuestion = Node.create({
  name: N.ideaQuestion,
  content: "inline*",
  defining: true,
  selectable: false,
  parseHTML() {
    return [{ tag: "div[data-note-idea-question]" }];
  },
  renderHTML() {
    return [
      "div",
      {
        "data-note-idea-question": "",
        class: `min-h-7 min-w-0 break-words whitespace-pre-wrap ${NOTE_HEADING_CLASS[2]}`,
      },
      0,
    ];
  },
  addProseMirrorPlugins() {
    return [
      // An empty question shows what to write; ideas sit only at the top.
      new Plugin({
        key: new PluginKey("noteIdeaQuestionPlaceholder"),
        props: {
          decorations: (state) => {
            const found: Decoration[] = [];
            state.doc.forEach((child, offset) => {
              const question = child.firstChild;
              if (
                child.type.name !== N.idea ||
                question?.type.name !== N.ideaQuestion ||
                question.content.size > 0
              ) {
                return;
              }
              found.push(
                Decoration.node(offset + 1, offset + 1 + question.nodeSize, {
                  class: QUESTION_PLACEHOLDER_CLASS,
                  "data-placeholder": IDEA_QUESTION_PLACEHOLDER,
                }),
              );
            });
            return DecorationSet.create(state.doc, found);
          },
        },
      }),
    ];
  },
});

/** The Go deeper fold: always the idea's last child, by the content rule. */
export const NoteIdeaDeeper = Node.create({
  name: N.ideaDeeper,
  content: "block+",
  defining: true,
  isolating: true,
  parseHTML() {
    return [{ tag: "div[data-note-idea-deeper]" }];
  },
  renderHTML() {
    return ["div", { "data-note-idea-deeper": "" }, 0];
  },
  addNodeView() {
    return ReactNodeViewRenderer(IdeaDeeperView);
  },
});

/** An idea's attributes from its HTML: an id only when it is a valid one. */
function checkIdea(attrs: Record<string, unknown>) {
  return noteHeadingIdSchema.safeParse(attrs.id).success
    ? { id: attrs.id }
    : {};
}

/**
 * One idea: the learner's question, the blocks that answer it, then an
 * optional Go deeper fold. Not in the `block` group, so only the document
 * holds it.
 */
export const NoteIdea = Node.create({
  name: N.idea,
  content: `${N.ideaQuestion} block+ ${N.ideaDeeper}?`,
  defining: true,
  isolating: true,
  addAttributes() {
    return checkedAttributes({ id: null });
  },
  parseHTML() {
    return [
      {
        tag: "div[data-note-idea-block]",
        getAttrs: (element) => checkIdea(readNoteAttrs(element)),
      },
    ];
  },
  renderHTML({ node }) {
    return [
      "div",
      { "data-note-idea-block": "", ...writeNoteAttrs(node.attrs) },
      0,
    ];
  },
  addNodeView() {
    return ReactNodeViewRenderer(IdeaView);
  },
  addCommands() {
    return {
      insertIdea:
        () =>
        ({ state, tr, dispatch }) => {
          if (ideaToolSpot(state) === "blocked") return false;
          if (!dispatch) return true;
          const { selection } = state;
          const { $from } = selection;
          const { schema } = state;
          const idea = schema.nodes[N.idea]!.create(
            { id: newHeadingId("", anchorIds(state.doc)) },
            [
              schema.nodes[N.ideaQuestion]!.create(),
              schema.nodes[N.paragraph]!.create(),
            ],
          );
          const inIdea = ideaAround(state);
          let from: number;
          let to: number;
          if (inIdea) {
            from = to = inIdea.pos + inIdea.node.nodeSize;
          } else if ($from.depth === 0) {
            from = to = selection.to;
          } else if (
            $from.depth === 1 &&
            $from.parent.type.name === N.paragraph &&
            $from.parent.content.size === 0
          ) {
            // An empty top-level line becomes the idea.
            from = $from.before(1);
            to = $from.after(1);
          } else {
            from = to = $from.after(1);
          }
          tr.replaceWith(from, to, idea);
          tr.setSelection(TextSelection.create(tr.doc, from + 2));
          tr.scrollIntoView();
          return true;
        },
      turnIntoIdea:
        () =>
        ({ state, tr, dispatch }) => {
          if (ideaToolSpot(state) !== "turn") return false;
          if (!dispatch) return true;
          const { $from } = state.selection;
          const index = $from.index(0);
          const heading = $from.parent;
          // Mark the heading so it is found among the note's blocks.
          const marker = newHeadingId("turn-into-idea", anchorIds(state.doc));
          const json = state.doc.toJSON() as TiptapNode;
          const content = [...(json.content ?? [])];
          content[index] = {
            ...content[index]!,
            attrs: { ...content[index]!.attrs, id: marker },
          };
          const blocks = toDoc({ ...json, content }).blocks;
          const at = blocks.findIndex(
            (block) => block.type === "heading" && block.id === marker,
          );
          const turned = at === -1 ? null : ideaFromHeading(blocks, at);
          const idea = turned?.[at];
          if (!turned || idea?.type !== "idea") return false;
          // Links to the heading keep working: the idea takes its id.
          const others = new Set(
            noteHeadings({ schemaVersion: 1, blocks: turned }).map(
              (entry) => entry.id,
            ),
          );
          others.delete(marker);
          const id = heading.attrs.id as string | null;
          const ideaBlock: NoteBlock = {
            ...idea,
            id:
              id && !others.has(id)
                ? id
                : newHeadingId(inlineText(idea.question), others),
          };
          turned[at] = ideaBlock;
          let doc: PmNode;
          try {
            doc = state.schema.nodeFromJSON(
              fromDoc({ schemaVersion: 1, blocks: turned }),
            );
            doc.check();
          } catch {
            return false;
          }
          closeHistory(tr);
          tr.replaceWith(0, tr.doc.content.size, doc.content);
          let pos = 0;
          for (let i = 0; i < at; i += 1) pos += tr.doc.child(i).nodeSize;
          const question = tr.doc.child(at).firstChild!;
          tr.setSelection(
            TextSelection.create(tr.doc, pos + 2 + question.content.size),
          );
          tr.scrollIntoView();
          return true;
        },
      addIdeaDeeper:
        () =>
        ({ state, tr, dispatch }) => {
          const idea = ideaAround(state);
          if (!idea || !canAddIdeaDeeper(state)) return false;
          if (!dispatch) return true;
          const at = idea.pos + idea.node.nodeSize - 1;
          tr.insert(
            at,
            state.schema.nodes[N.ideaDeeper]!.create(
              null,
              state.schema.nodes[N.paragraph]!.create(),
            ),
          );
          tr.setSelection(TextSelection.create(tr.doc, at + 2));
          tr.scrollIntoView();
          return true;
        },
    };
  },
});
