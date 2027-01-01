import { Node } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import { ReactNodeViewRenderer } from "@tiptap/react";
import {
  NOTE_TIMELINE_MAX_EVENTS,
  NOTE_TIMELINE_MIN_EVENTS,
  NOTE_TIMELINE_WHEN_MAX,
  noteBlockSchema,
  TIMELINE_ICONS,
  type NoteBlock,
  type TimelineIcon,
} from "@veolms/contracts";
import { TIPTAP_NODE as N } from "@veolms/lesson-notes";
import {
  checkedAttributes,
  readNoteAttrs,
  writeNoteAttrs,
} from "./clipboardAttributes";
import { blockPlace } from "./blockSpot";
import { TimelineEventView, TimelineView } from "./timelineViews";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    noteTimeline: {
      /** A timeline with two empty milestone events, after the current block. */
      insertTimeline: () => ReturnType;
    };
  }
}

/** A picture attribute back only when the note would keep it. */
function checkedPicture(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null) return null;
  const event = { when: "x", icon: "milestone", picture: value, content: [] };
  const block = { type: "timeline", events: [event, event] };
  return noteBlockSchema.safeParse(block as unknown as NoteBlock).success
    ? (value as Record<string, unknown>)
    : null;
}

/** A timeline: two to twelve events, each an icon, a time, a picture and a line. */
export const NoteTimeline = Node.create({
  name: N.timeline,
  group: "block",
  content: `${N.timelineEvent}{${NOTE_TIMELINE_MIN_EVENTS},${NOTE_TIMELINE_MAX_EVENTS}}`,
  defining: true,
  isolating: true,
  parseHTML() {
    return [{ tag: "div[data-note-timeline]" }];
  },
  renderHTML() {
    return ["div", { "data-note-timeline": "" }, 0];
  },
  addNodeView() {
    return ReactNodeViewRenderer(TimelineView);
  },
  addCommands() {
    return {
      insertTimeline:
        () =>
        ({ state, tr, dispatch }) => {
          const { $from } = state.selection;
          const { schema } = state;
          const timeline = schema.nodes[N.timeline]!;
          const event = () =>
            schema.nodes[N.timelineEvent]!.create({
              when: "",
              icon: "milestone",
              picture: null,
            });
          const node = timeline.create(null, [event(), event()]);
          // The nearest place that takes a block, going up from the cursor.
          // A table cell holds only text in the note format.
          const inTable = Array.from(
            { length: $from.depth },
            (_, depth) => $from.node(depth + 1).type.name,
          ).includes(N.table);
          if (inTable) return false;
          const place = blockPlace($from, timeline);
          let from: number;
          let to: number;
          if (place) {
            ({ from, to } = place);
          } else {
            if (!state.doc.canReplaceWith(0, 0, timeline)) return false;
            from = to = state.selection.to;
          }
          if (!dispatch) return true;
          tr.replaceWith(from, to, node);
          // The cursor goes in the first event's line.
          tr.setSelection(TextSelection.create(tr.doc, from + 2));
          tr.scrollIntoView();
          return true;
        },
    };
  },
});

/** One event: its icon, time and picture are attributes; its line is the text. */
export const NoteTimelineEvent = Node.create({
  name: N.timelineEvent,
  content: "inline*",
  defining: true,
  isolating: true,
  selectable: false,
  addAttributes() {
    return checkedAttributes({ when: "", icon: "milestone", picture: null });
  },
  parseHTML() {
    return [
      {
        tag: "div[data-note-timeline-event]",
        getAttrs: (element) => {
          const attrs = readNoteAttrs(element);
          return {
            when:
              typeof attrs.when === "string"
                ? attrs.when.slice(0, NOTE_TIMELINE_WHEN_MAX)
                : "",
            icon: (TIMELINE_ICONS as readonly unknown[]).includes(attrs.icon)
              ? (attrs.icon as TimelineIcon)
              : "milestone",
            picture: checkedPicture(attrs.picture),
          };
        },
      },
    ];
  },
  renderHTML({ node }) {
    return [
      "div",
      { "data-note-timeline-event": "", ...writeNoteAttrs(node.attrs) },
      0,
    ];
  },
  addKeyboardShortcuts() {
    // An event is one line: Enter would split it into a second event.
    return { Enter: () => this.editor.isActive(N.timelineEvent) };
  },
  addNodeView() {
    return ReactNodeViewRenderer(TimelineEventView);
  },
});
