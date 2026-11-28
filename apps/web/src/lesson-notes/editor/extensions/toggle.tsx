import { CaretRightIcon as CaretRight } from "@phosphor-icons/react/CaretRight";
import { Node } from "@tiptap/core";
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type ReactNodeViewProps,
} from "@tiptap/react";
import { TextSelection } from "@tiptap/pm/state";
import { NOTE_COLORS, type NoteColor } from "@veolms/contracts";
import { TIPTAP_NODE as N } from "@veolms/lesson-notes";
import { useState } from "react";
import { noteBlockColorClass } from "../../blocks";
import {
  checkedAttributes,
  readNoteAttrs,
  writeNoteAttrs,
} from "./clipboardAttributes";
import { EDITOR_BODY_CLASS } from "./editorClasses";

/** The always-visible line of a toggle. */
export const ToggleSummary = Node.create({
  name: N.toggleSummary,
  content: "inline*",
  defining: true,
  selectable: false,
  parseHTML() {
    return [{ tag: "div[data-note-toggle-summary]" }];
  },
  renderHTML() {
    return [
      "div",
      {
        "data-note-toggle-summary": "",
        class: "min-h-7 min-w-0 break-words whitespace-pre-wrap",
      },
      0,
    ];
  },
});

/**
 * In the editor every toggle shows its inside until the caret closes it
 * here; that is only a view. Whether learners first see it open is the
 * `open` attribute, set in the layout panel.
 */
function ToggleView({ node }: ReactNodeViewProps) {
  const [shown, setShown] = useState(true);
  const color = node.attrs.color as NoteColor | null;
  return (
    <NodeViewWrapper
      className={`relative ${noteBlockColorClass(color ?? undefined)}`}
    >
      <button
        type="button"
        contentEditable={false}
        aria-expanded={shown}
        aria-label={shown ? "Hide what is inside" : "Show what is inside"}
        onClick={() => setShown((value) => !value)}
        className="absolute top-0 left-0 grid size-7 place-items-center rounded-md text-(--muted) transition-colors hover:bg-(--hover) hover:text-(--text)"
      >
        <CaretRight
          size={14}
          weight="bold"
          className={`motion-safe:transition-transform ${shown ? "rotate-90" : ""}`}
        />
      </button>
      <NodeViewContent
        className={`pl-8 ${EDITOR_BODY_CLASS} ${shown ? "" : "[&>div>*:not(:first-child)]:hidden"}`}
      />
    </NodeViewWrapper>
  );
}

/**
 * A toggle: a summary line (or, for a toggle heading, a heading) and the
 * blocks that open beneath it.
 */
/** A toggle's attributes from its HTML: only what the note would hold. */
function checkToggle(attrs: Record<string, unknown>) {
  return {
    ...(typeof attrs.open === "boolean" ? { open: attrs.open } : {}),
    ...((NOTE_COLORS as readonly unknown[]).includes(attrs.color)
      ? { color: attrs.color }
      : {}),
  };
}

export const Toggle = Node.create({
  name: N.toggle,
  group: "block",
  content: `(${N.toggleSummary} | ${N.heading}) block*`,
  defining: true,
  addAttributes() {
    return checkedAttributes({ open: false, color: null });
  },
  parseHTML() {
    return [
      {
        tag: "div[data-note-toggle-block]",
        getAttrs: (element) => checkToggle(readNoteAttrs(element)),
      },
    ];
  },
  renderHTML({ node }) {
    return [
      "div",
      { "data-note-toggle-block": "", ...writeNoteAttrs(node.attrs) },
      0,
    ];
  },
  addNodeView() {
    return ReactNodeViewRenderer(ToggleView);
  },
  addKeyboardShortcuts() {
    return {
      // Enter at the end of a toggle's summary starts its first inside line.
      Enter: ({ editor }) => {
        const { $from, empty } = editor.state.selection;
        if (!empty) return false;
        const summary = $from.parent;
        if (
          summary.type.name !== N.toggleSummary &&
          !(
            summary.type.name === N.heading &&
            $from.node(-1)?.type.name === N.toggle
          )
        ) {
          return false;
        }
        if ($from.parentOffset !== summary.content.size) return false;
        const insertAt = $from.after();
        return editor
          .chain()
          .command(({ tr, state }) => {
            tr.insert(insertAt, state.schema.nodes.paragraph!.create());
            tr.setSelection(TextSelection.create(tr.doc, insertAt + 1));
            return true;
          })
          .run();
      },
    };
  },
});
