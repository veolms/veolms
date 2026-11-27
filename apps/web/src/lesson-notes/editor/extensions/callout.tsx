import { Node } from "@tiptap/core";
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type ReactNodeViewProps,
} from "@tiptap/react";
import type { NoteCalloutIcon, NoteColor } from "@veolms/contracts";
import { TIPTAP_NODE as N } from "@veolms/lesson-notes";
import { NoteCalloutIconView, noteCalloutClass } from "../../blocks";
import { EDITOR_BODY_CLASS } from "./editorClasses";

function CalloutView({ node }: ReactNodeViewProps) {
  const color = (node.attrs.color as NoteColor | null) ?? "gray_background";
  return (
    <NodeViewWrapper
      className={noteCalloutClass(color)}
      style={{ gap: node.attrs.gap as number }}
    >
      <span contentEditable={false} className="flex shrink-0 select-none">
        <NoteCalloutIconView icon={node.attrs.icon as NoteCalloutIcon} />
      </span>
      <NodeViewContent className={`min-w-0 flex-1 ${EDITOR_BODY_CLASS}`} />
    </NodeViewWrapper>
  );
}

/**
 * A callout: an icon and blocks on a tint. `lead` says the first paragraph
 * is the callout's own text (as Notion stores it), not a block inside it.
 */
export const Callout = Node.create({
  name: N.callout,
  group: "block",
  content: "block+",
  defining: true,
  addAttributes() {
    return {
      icon: { default: "💡" },
      color: { default: "gray_background" },
      gap: { default: 8 },
      lead: { default: false },
    };
  },
  parseHTML() {
    return [{ tag: "div[data-note-callout]" }];
  },
  renderHTML() {
    return ["div", { "data-note-callout": "" }, 0];
  },
  addNodeView() {
    return ReactNodeViewRenderer(CalloutView);
  },
});
