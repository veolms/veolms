import { Node } from "@tiptap/core";
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type ReactNodeViewProps,
} from "@tiptap/react";
import {
  NOTE_COLORS,
  NOTE_GAPS,
  noteBlockSchema,
  type NoteBlock,
  type NoteCalloutIcon,
  type NoteColor,
} from "@veolms/contracts";
import { TIPTAP_NODE as N } from "@veolms/lesson-notes";
import { NoteCalloutIconView, noteCalloutClass } from "../../blocks";
import {
  checkedAttributes,
  readNoteAttrs,
  writeNoteAttrs,
} from "./clipboardAttributes";
import { EDITOR_BODY_CLASS } from "./editorClasses";

/** A callout's attributes from its HTML: only what the note would hold. */
function checkCallout(attrs: Record<string, unknown>) {
  const checked: Record<string, unknown> = {};
  if ("icon" in attrs) {
    const block = {
      type: "callout",
      icon: attrs.icon,
      color: "gray_background",
      gap: 8,
      content: [],
      children: [],
    };
    if (noteBlockSchema.safeParse(block as unknown as NoteBlock).success) {
      checked.icon = attrs.icon as NoteCalloutIcon;
    }
  }
  if ((NOTE_COLORS as readonly unknown[]).includes(attrs.color)) {
    checked.color = attrs.color;
  }
  if ((NOTE_GAPS as readonly unknown[]).includes(attrs.gap)) {
    checked.gap = attrs.gap;
  }
  if (typeof attrs.lead === "boolean") checked.lead = attrs.lead;
  return checked;
}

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
    return checkedAttributes({
      icon: "💡",
      color: "gray_background",
      gap: 8,
      lead: false,
    });
  },
  parseHTML() {
    return [
      {
        tag: "div[data-note-callout]",
        getAttrs: (element) => checkCallout(readNoteAttrs(element)),
      },
    ];
  },
  renderHTML({ node }) {
    return [
      "div",
      { "data-note-callout": "", ...writeNoteAttrs(node.attrs) },
      0,
    ];
  },
  addNodeView() {
    return ReactNodeViewRenderer(CalloutView);
  },
});
