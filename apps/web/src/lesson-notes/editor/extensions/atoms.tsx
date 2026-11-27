import { Node, type NodeConfig } from "@tiptap/core";
import {
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type ReactNodeViewProps,
} from "@tiptap/react";
import type {
  NoteBookmarkBlock,
  NoteEmbedBlock,
  NoteImageBlock,
  NoteInline,
  NoteMathBlock,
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
import { selectedRing } from "./editorClasses";

/**
 * Blocks with no text to type in (a picture, an embed, a bookmark, an
 * equation, the table of contents) are drawn by the reader's own block
 * components. They are chosen as a whole; the layout panel edits them.
 * Inside, clicks are off so an embed's frame cannot take the pointer.
 */
function atomView(Draw: ComponentType<{ attrs: Record<string, unknown> }>) {
  return function AtomView({ node, selected }: ReactNodeViewProps) {
    return (
      <NodeViewWrapper data-drag-handle="" className={selectedRing(selected)}>
        <div className="pointer-events-none">
          <Draw attrs={node.attrs} />
        </div>
      </NodeViewWrapper>
    );
  };
}

function atom(
  name: string,
  attributes: Record<string, unknown>,
  Draw: ComponentType<{ attrs: Record<string, unknown> }>,
): Node {
  const config: Partial<NodeConfig> = {
    name,
    group: "block",
    atom: true,
    selectable: true,
    draggable: true,
    addAttributes() {
      return Object.fromEntries(
        Object.entries(attributes).map(([key, value]) => [
          key,
          { default: value },
        ]),
      );
    },
    parseHTML() {
      return [{ tag: `div[data-note-block="${name}"]` }];
    },
    renderHTML() {
      return ["div", { "data-note-block": name }];
    },
    addNodeView() {
      return ReactNodeViewRenderer(atomView(Draw));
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
);

export const NoteEmbed = atom(
  N.embed,
  { provider: null, url: "" },
  ({ attrs }) => <NoteEmbedView block={attrs as unknown as NoteEmbedBlock} />,
);

export const NoteBookmark = atom(
  N.bookmark,
  { url: "", title: "", description: "" },
  ({ attrs }) => (
    <NoteBookmarkView block={attrs as unknown as NoteBookmarkBlock} />
  ),
);

export const NoteMath = atom(N.math, { latex: "" }, ({ attrs }) => (
  <NoteMathView block={attrs as unknown as NoteMathBlock} />
));

function DrawToc() {
  return (
    <div className="min-h-7">
      <NoteTocBlock />
    </div>
  );
}

export const NoteToc = atom(N.toc, {}, DrawToc);
