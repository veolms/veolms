import type { Editor } from "@tiptap/react";
import { closeHistory } from "@tiptap/pm/history";
import { Fragment, type Node as PmNode } from "@tiptap/pm/model";
import {
  NodeSelection,
  TextSelection,
  type Transaction,
} from "@tiptap/pm/state";
import {
  NOTE_TIMELINE_MAX_EVENTS,
  NOTE_TIMELINE_MIN_EVENTS,
  noteHeadingIdSchema,
} from "@veolms/contracts";
import { columnWidths, TIPTAP_NODE as N } from "@veolms/lesson-notes";

/*
 * The changes the settings panel makes, each one transaction through the
 * editor, so undo takes it back in one step and the note stays one the
 * format holds (the editor's schema refuses any other shape).
 */

/**
 * Runs `change` on a transaction; nothing happens when it answers false.
 * With `focus`, the cursor goes back to the note (to type in what was made).
 */
function change(
  editor: Editor,
  run: (tr: Transaction) => boolean,
  focus = false,
): boolean {
  const chain = editor.chain();
  return (focus ? chain.focus() : chain).command(({ tr }) => run(tr)).run();
}

/** Puts the cursor at `pos` (in text) or chooses the block there, and shows it. */
export function jumpTo(editor: Editor, pos: number, block = false): void {
  const chain = editor.chain().focus();
  (block ? chain.setNodeSelection(pos) : chain.setTextSelection(pos))
    .scrollIntoView()
    .run();
}

// ---------------------------------------------------------------------------
// Link names (heading and idea ids)

/** The link names every heading and idea has, but the one at `pos`. */
function anchorIdsBesides(doc: PmNode, pos: number): Set<string> {
  const ids = new Set<string>();
  doc.descendants((node, at) => {
    if (node.type.name !== N.heading && node.type.name !== N.idea) return true;
    const id = node.attrs.id as string | null;
    if (id && at !== pos) ids.add(id);
    return node.type.name !== N.heading;
  });
  return ids;
}

/** Sets a heading's or idea's link name, or answers why it cannot. */
export function setAnchorId(
  editor: Editor,
  pos: number,
  typed: string,
): string | null {
  const id = typed.trim();
  if (!noteHeadingIdSchema.safeParse(id).success) {
    return "Use small letters, digits and single dashes, for example what-is-a-server.";
  }
  if (anchorIdsBesides(editor.state.doc, pos).has(id)) {
    return "Another heading or idea in this note already uses that name.";
  }
  change(editor, (tr) => {
    const node = tr.doc.nodeAt(pos);
    if (!node) return false;
    tr.setNodeMarkup(pos, undefined, { ...node.attrs, id });
    return true;
  });
  return null;
}

// ---------------------------------------------------------------------------
// Headings

/** Blocks that may hold a quiz or lab block directly (the note format's rule). */
const LINK_BLOCK_HOLDERS = new Set<string>([
  N.doc,
  N.toggle,
  N.idea,
  N.ideaDeeper,
]);

/**
 * Whether the heading at `pos` can fold (become a toggle heading) or
 * unfold (its toggle opened out into the heading and its blocks), and why
 * not.
 */
export function headingFold(
  editor: Editor,
  pos: number,
): { folded: boolean; canChange: boolean; why?: string } {
  const { doc, schema } = editor.state;
  const $pos = doc.resolve(pos);
  const heading = doc.nodeAt(pos);
  const folded = $pos.parent.type.name === N.toggle && $pos.index() === 0;
  if (!heading) return { folded, canChange: false };
  if (!folded) {
    const toggle = schema.nodes[N.toggle]!.create({ open: false }, heading);
    return {
      folded,
      canChange: $pos.parent.canReplace(
        $pos.index(),
        $pos.index() + 1,
        Fragment.from(toggle),
      ),
    };
  }
  const toggle = $pos.parent;
  const $toggle = doc.resolve(pos - 1);
  const holder = $toggle.parent;
  const index = $toggle.index();
  let hasLinkBlock = false;
  toggle.forEach((child) => {
    if (child.type.name === N.quiz || child.type.name === N.lab) {
      hasLinkBlock = true;
    }
  });
  if (hasLinkBlock && !LINK_BLOCK_HOLDERS.has(holder.type.name)) {
    return {
      folded,
      canChange: false,
      why: "It holds a quiz or lab, which can only sit in a fold here.",
    };
  }
  return {
    folded,
    canChange: holder.canReplace(index, index + 1, toggle.content),
  };
}

/** Folds the heading at `pos` (a toggle heading) or opens its fold out. */
export function setHeadingFold(editor: Editor, pos: number, fold: boolean) {
  change(editor, (tr) => {
    const heading = tr.doc.nodeAt(pos);
    if (!heading) return false;
    const $pos = tr.doc.resolve(pos);
    const folded = $pos.parent.type.name === N.toggle && $pos.index() === 0;
    if (fold === folded) return false;
    if (fold) {
      const toggle = tr.doc.type.schema.nodes[N.toggle]!.create(
        { open: false },
        heading,
      );
      tr.replaceWith(pos, pos + heading.nodeSize, toggle);
      tr.setSelection(TextSelection.create(tr.doc, pos + 2));
    } else {
      const toggle = $pos.parent;
      const togglePos = pos - 1;
      tr.replaceWith(togglePos, togglePos + toggle.nodeSize, toggle.content);
      tr.setSelection(TextSelection.create(tr.doc, togglePos + 1));
    }
    return true;
  });
}

// ---------------------------------------------------------------------------
// Ideas

/** The idea's question as plain words, or null when it has formatting. */
export function plainQuestion(idea: PmNode): string | null {
  const question = idea.firstChild;
  if (question?.type.name !== N.ideaQuestion) return null;
  let plain = true;
  question.forEach((child) => {
    if (!child.isText || child.marks.length > 0) plain = false;
  });
  return plain ? question.textContent : null;
}

/** Writes the idea's question (plain words) in place of what it says. */
export function setIdeaQuestion(editor: Editor, pos: number, text: string) {
  change(editor, (tr) => {
    const idea = tr.doc.nodeAt(pos);
    const question = idea?.firstChild;
    if (idea?.type.name !== N.idea || !question) return false;
    const from = pos + 2;
    const to = from + question.content.size;
    if (text) tr.replaceWith(from, to, tr.doc.type.schema.text(text));
    else tr.delete(from, to);
    return true;
  });
}

/**
 * Adds the Go deeper fold (with an empty line, where the cursor goes) or
 * takes it away, in one step.
 */
export function setIdeaDeeper(editor: Editor, pos: number, on: boolean) {
  change(
    editor,
    (tr) => {
      const idea = tr.doc.nodeAt(pos);
      if (idea?.type.name !== N.idea) return false;
      const last = idea.lastChild;
      const has = last?.type.name === N.ideaDeeper;
      if (on === has) return false;
      const end = pos + idea.nodeSize - 1;
      closeHistory(tr);
      if (on) {
        const { schema } = tr.doc.type;
        tr.insert(
          end,
          schema.nodes[N.ideaDeeper]!.create(
            null,
            schema.nodes[N.paragraph]!.create(),
          ),
        );
        tr.setSelection(TextSelection.create(tr.doc, end + 2));
      } else if (last) {
        tr.delete(end - last.nodeSize, end);
        // The cursor stays in the idea, at the end of what is left.
        tr.setSelection(
          TextSelection.near(tr.doc.resolve(end - last.nodeSize - 1), -1),
        );
      }
      return true;
    },
    on,
  );
}

// ---------------------------------------------------------------------------
// Timelines

/** Where each event of the timeline at `pos` starts. */
export function eventPositions(timeline: PmNode, pos: number): number[] {
  const positions: number[] = [];
  timeline.forEach((_, offset) => positions.push(pos + 1 + offset));
  return positions;
}

export function setEventAttrs(
  editor: Editor,
  timelinePos: number,
  index: number,
  attrs: Record<string, unknown>,
) {
  change(editor, (tr) => {
    const timeline = tr.doc.nodeAt(timelinePos);
    if (timeline?.type.name !== N.timeline) return false;
    const at = eventPositions(timeline, timelinePos)[index];
    const event = at === undefined ? null : tr.doc.nodeAt(at);
    if (at === undefined || !event) return false;
    tr.setNodeMarkup(at, undefined, { ...event.attrs, ...attrs });
    return true;
  });
}

export function addTimelineEvent(editor: Editor, timelinePos: number) {
  change(editor, (tr) => {
    const timeline = tr.doc.nodeAt(timelinePos);
    if (
      timeline?.type.name !== N.timeline ||
      timeline.childCount >= NOTE_TIMELINE_MAX_EVENTS
    ) {
      return false;
    }
    const event = tr.doc.type.schema.nodes[N.timelineEvent]!.create({
      when: "",
      icon: "milestone",
      picture: null,
    });
    const end = timelinePos + timeline.nodeSize - 1;
    tr.insert(end, event);
    tr.setSelection(TextSelection.create(tr.doc, end + 1));
    return true;
  });
}

export function removeTimelineEvent(
  editor: Editor,
  timelinePos: number,
  index: number,
) {
  change(editor, (tr) => {
    const timeline = tr.doc.nodeAt(timelinePos);
    if (
      timeline?.type.name !== N.timeline ||
      timeline.childCount <= NOTE_TIMELINE_MIN_EVENTS
    ) {
      return false;
    }
    const at = eventPositions(timeline, timelinePos)[index];
    const event = at === undefined ? null : tr.doc.nodeAt(at);
    if (at === undefined || !event) return false;
    tr.delete(at, at + event.nodeSize);
    // The cursor stays in the timeline: in the event before, or the new first.
    const after = tr.doc.nodeAt(timelinePos);
    if (after) {
      const positions = eventPositions(after, timelinePos);
      const near = positions[Math.max(0, index - 1)]!;
      tr.setSelection(TextSelection.create(tr.doc, near + 1));
    }
    return true;
  });
}

/** Moves event `index` one place earlier (-1) or later (1). */
export function moveTimelineEvent(
  editor: Editor,
  timelinePos: number,
  index: number,
  by: -1 | 1,
) {
  change(editor, (tr) => {
    const timeline = tr.doc.nodeAt(timelinePos);
    const other = index + by;
    if (
      timeline?.type.name !== N.timeline ||
      other < 0 ||
      other >= timeline.childCount
    ) {
      return false;
    }
    const events: PmNode[] = [];
    timeline.forEach((event) => events.push(event));
    [events[index], events[other]] = [events[other]!, events[index]!];
    tr.replaceWith(
      timelinePos + 1,
      timelinePos + timeline.nodeSize - 1,
      Fragment.fromArray(events),
    );
    // The cursor goes with the event that moved, so its settings stay shown.
    const moved = tr.doc.nodeAt(timelinePos);
    const at = moved ? eventPositions(moved, timelinePos)[other] : undefined;
    if (at !== undefined) tr.setSelection(TextSelection.create(tr.doc, at + 1));
    return true;
  });
}

// ---------------------------------------------------------------------------
// Columns

/** Adds an empty column at the end; the others give it an equal share. */
export function addColumn(editor: Editor, pos: number) {
  change(editor, (tr) => {
    const columns = tr.doc.nodeAt(pos);
    if (columns?.type.name !== N.columns || columns.childCount >= 5) {
      return false;
    }
    const count = columns.childCount;
    const stored = columns.attrs.widths as number[] | null;
    const widths =
      Array.isArray(stored) && stored.length === count
        ? stored
        : Array.from({ length: count }, () => 1 / count);
    tr.setNodeMarkup(pos, undefined, {
      ...columns.attrs,
      widths: columnWidths([
        ...widths.map((width) => (width * count) / (count + 1)),
        1 / (count + 1),
      ]),
    });
    const { schema } = tr.doc.type;
    tr.insert(
      pos + columns.nodeSize - 1,
      schema.nodes[N.column]!.create(null, schema.nodes[N.paragraph]!.create()),
    );
    return true;
  });
}

/**
 * Takes the last column away. What it holds moves to the end of the
 * column before it, so nothing written is lost.
 */
export function removeLastColumn(editor: Editor, pos: number) {
  change(editor, (tr) => {
    const columns = tr.doc.nodeAt(pos);
    if (columns?.type.name !== N.columns || columns.childCount <= 2) {
      return false;
    }
    const count = columns.childCount;
    const last = columns.child(count - 1);
    const before = columns.child(count - 2);
    const lastIsEmpty =
      last.childCount === 1 &&
      last.firstChild?.type.name === N.paragraph &&
      last.firstChild.content.size === 0;
    const merged = lastIsEmpty
      ? before
      : before.copy(before.content.append(last.content));
    const kept: PmNode[] = [];
    for (let index = 0; index < count - 2; index += 1) {
      kept.push(columns.child(index));
    }
    kept.push(merged);
    const stored = columns.attrs.widths as number[] | null;
    const widths =
      Array.isArray(stored) && stored.length === count
        ? stored.slice(0, -1)
        : kept.map(() => 1);
    const next = columns.type.create(
      { ...columns.attrs, widths: columnWidths(widths) },
      kept,
    );
    tr.replaceWith(pos, pos + columns.nodeSize, next);
    if (tr.selection.from >= pos + next.nodeSize) {
      tr.setSelection(TextSelection.near(tr.doc.resolve(pos + 1)));
    }
    return true;
  });
}

// ---------------------------------------------------------------------------
// Quiz and lab blocks

/** Points the quiz or lab block at `pos` at another quiz or lab. */
export function relinkBlock(
  editor: Editor,
  pos: number,
  attrs: { quizId: string } | { assignmentId: string },
) {
  change(editor, (tr) => {
    const node = tr.doc.nodeAt(pos);
    if (node?.type.name !== ("quizId" in attrs ? N.quiz : N.lab)) return false;
    tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...attrs });
    tr.setSelection(NodeSelection.create(tr.doc, pos));
    return true;
  });
}
