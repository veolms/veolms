import { Node, type NodeConfig } from "@tiptap/core";
import { NodeSelection, Plugin, TextSelection } from "@tiptap/pm/state";
import {
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type Editor,
  type ReactNodeViewProps,
} from "@tiptap/react";
import {
  noteBlockSchema,
  type NoteBlock,
  type NoteBookmarkBlock,
  type NoteEmbedBlock,
  type NoteImageBlock,
  type NoteInline,
  type NoteMathBlock,
} from "@veolms/contracts";
import { TIPTAP_NODE as N } from "@veolms/lesson-notes";
import type { ComponentType } from "react";
import {
  NoteBookmarkBlock as NoteBookmarkView,
  NoteEmbedBlock as NoteEmbedView,
  NoteImageBlock as NoteImageView,
  NoteMathBlock as NoteMathView,
  NoteTocBlock,
  NOTE_CARD_CLASS,
} from "../../blocks";
import {
  checkedAttributes,
  readNoteAttrs,
  writeNoteAttrs,
} from "./clipboardAttributes";
import { DrawLabCard, DrawQuizCard } from "../NoteLinkCards";
import { selectedRing } from "./editorClasses";

interface AtomDrawProps {
  attrs: Record<string, unknown>;
  /** Where this block sits, for a card that needs its place in the note. */
  editor?: Editor;
  getPos?: () => number | undefined;
}

/**
 * Blocks with no text to type in (a picture, an embed, a bookmark, an
 * equation, the table of contents) are drawn by the reader's own block
 * components. They are chosen as a whole; the layout panel edits them.
 * Inside, clicks are off so an embed's frame cannot take the pointer.
 */
function atomView(Draw: ComponentType<AtomDrawProps>, interactive: boolean) {
  return function AtomView({
    node,
    selected,
    editor,
    getPos,
  }: ReactNodeViewProps) {
    return (
      <NodeViewWrapper data-drag-handle="" className={selectedRing(selected)}>
        <div className={interactive ? undefined : "pointer-events-none"}>
          <Draw attrs={node.attrs} editor={editor} getPos={getPos} />
        </div>
      </NodeViewWrapper>
    );
  };
}

/**
 * An atom block. Its attributes travel in its HTML (a copy inside the
 * editor keeps them) and come back only through `check`, which builds the
 * note block and lets the contract's own schema decide. HTML that fails it
 * makes no block at all.
 */
function atom(
  name: string,
  attributes: Record<string, unknown>,
  Draw: ComponentType<AtomDrawProps>,
  check: (attrs: Record<string, unknown>) => Record<string, unknown> | null,
  // A card with buttons of its own (a quiz's "Open in quiz builder") takes
  // the pointer; the other blocks leave it to the editor.
  interactive = false,
): Node {
  const config: Partial<NodeConfig> = {
    name,
    group: "block",
    atom: true,
    selectable: true,
    draggable: true,
    addAttributes() {
      return checkedAttributes(attributes);
    },
    parseHTML() {
      return [
        {
          tag: `div[data-note-block="${name}"]`,
          getAttrs: (element) => check(readNoteAttrs(element)) ?? false,
        },
      ];
    },
    renderHTML({ node }) {
      return [
        "div",
        { "data-note-block": name, ...writeNoteAttrs(node.attrs) },
      ];
    },
    addNodeView() {
      return ReactNodeViewRenderer(atomView(Draw, interactive));
    },
  };
  return Node.create(config);
}

function DrawImage({ attrs }: { attrs: Record<string, unknown> }) {
  const block: NoteImageBlock = {
    type: "image",
    ...(attrs.mediaId ? { mediaId: attrs.mediaId as string } : {}),
    ...(attrs.svg ? { svg: attrs.svg as string } : {}),
    alt: (attrs.alt as string) ?? "",
    caption: (attrs.caption as NoteInline[] | null) ?? [],
    width: Number(attrs.width) || 1,
    align: (attrs.align as NoteImageBlock["align"]) ?? "center",
  };
  if (!block.mediaId && !block.svg) {
    return (
      <div className={`px-4 py-3 text-sm text-(--muted) ${NOTE_CARD_CLASS}`}>
        A picture is missing here: {block.alt || "no name"}
      </div>
    );
  }
  return <NoteImageView block={block} />;
}

/** The attributes back when the note would hold this block, else null. */
function passes(block: Record<string, unknown>): boolean {
  return noteBlockSchema.safeParse(block as unknown as NoteBlock).success;
}

const str = (value: unknown) => (typeof value === "string" ? value : "");

function checkImage(attrs: Record<string, unknown>) {
  const caption = Array.isArray(attrs.caption) ? attrs.caption : [];
  const block = {
    type: "image",
    ...(attrs.mediaId != null ? { mediaId: attrs.mediaId } : {}),
    ...(attrs.svg != null ? { svg: attrs.svg } : {}),
    alt: str(attrs.alt),
    caption,
    width: attrs.width ?? 1,
    align: attrs.align ?? "center",
  };
  return passes(block)
    ? {
        mediaId: attrs.mediaId ?? null,
        svg: attrs.svg ?? null,
        alt: block.alt,
        caption: caption.length ? caption : null,
        width: block.width,
        align: block.align,
      }
    : null;
}

export const NoteImage = atom(
  N.image,
  {
    mediaId: null,
    svg: null,
    alt: "",
    caption: null,
    width: 1,
    align: "center",
  },
  DrawImage,
  checkImage,
);

export const NoteEmbed = atom(
  N.embed,
  { provider: null, url: "" },
  ({ attrs }) => <NoteEmbedView block={attrs as unknown as NoteEmbedBlock} />,
  (attrs) =>
    passes({ type: "embed", provider: attrs.provider, url: attrs.url })
      ? { provider: attrs.provider, url: attrs.url }
      : null,
);

export const NoteBookmark = atom(
  N.bookmark,
  { url: "", title: "", description: "" },
  ({ attrs }) => (
    <NoteBookmarkView block={attrs as unknown as NoteBookmarkBlock} />
  ),
  (attrs) => {
    const block = {
      type: "bookmark",
      url: str(attrs.url),
      title: str(attrs.title),
      description: str(attrs.description),
    };
    return passes(block)
      ? { url: block.url, title: block.title, description: block.description }
      : null;
  },
);

export const NoteMath = atom(
  N.math,
  { latex: "" },
  ({ attrs }) => <NoteMathView block={attrs as unknown as NoteMathBlock} />,
  (attrs) =>
    passes({ type: "math", latex: attrs.latex })
      ? { latex: attrs.latex }
      : null,
);

// In the editor the block says what it is: it lists the note's headings by
// itself, so there is nothing to type into.
function DrawToc() {
  return (
    <div className="grid gap-1.5 rounded-lg border border-dashed border-(--border) px-3.5 py-2.5">
      <span className="text-xs font-semibold text-(--text-secondary)">
        Table of contents
      </span>
      <NoteTocBlock emptyHint />
    </div>
  );
}

/**
 * Typing while the table of contents is chosen writes below it, in a new
 * paragraph, instead of replacing the block with the typed text.
 */
export const NoteToc = atom(N.toc, {}, DrawToc, () => ({})).extend({
  addProseMirrorPlugins() {
    const type = this.type;
    return [
      new Plugin({
        props: {
          handleTextInput(view, _from, _to, text) {
            const { selection } = view.state;
            if (
              !(selection instanceof NodeSelection) ||
              selection.node.type !== type
            )
              return false;
            const paragraph = view.state.schema.nodes.paragraph;
            if (!paragraph) return false;
            const after = selection.to;
            const tr = view.state.tr.insert(
              after,
              paragraph.create(null, view.state.schema.text(text)),
            );
            tr.setSelection(
              TextSelection.create(tr.doc, after + 1 + text.length),
            );
            view.dispatch(tr.scrollIntoView());
            return true;
          },
        },
      }),
    ];
  },
});

export const NoteQuizAtom = atom(
  N.quiz,
  { quizId: "" },
  DrawQuizCard,
  (attrs) =>
    passes({ type: "quiz", quizId: attrs.quizId })
      ? { quizId: attrs.quizId }
      : null,
  true,
);

export const NoteLabAtom = atom(
  N.lab,
  { assignmentId: "" },
  DrawLabCard,
  (attrs) =>
    passes({ type: "lab", assignmentId: attrs.assignmentId })
      ? { assignmentId: attrs.assignmentId }
      : null,
  true,
);
