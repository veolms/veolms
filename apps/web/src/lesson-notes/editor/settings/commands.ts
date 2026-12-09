import type { Editor } from "@tiptap/react";
import { closeHistory } from "@tiptap/pm/history";
import { Fragment, type Node as PmNode } from "@tiptap/pm/model";
import {
  NodeSelection,
  Selection,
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

/**
 * Shows the block at `pos`: chooses it (`block`), or puts the cursor in the
 * nearest text from there. A position between blocks (a list, a callout, a
 * table) finds the first text inside; a block with no text is chosen.
 */
export function jumpTo(editor: Editor, pos: number, block = false): void {
  editor
    .chain()
    .focus()
    .command(({ tr }) => {
      if (pos < 0 || pos > tr.doc.content.size) return false;
      const node = block ? tr.doc.nodeAt(pos) : null;
      tr.setSelection(
        node && NodeSelection.isSelectable(node)
          ? NodeSelection.create(tr.doc, pos)
          : Selection.near(tr.doc.resolve(pos)),
      );
      return true;
    })
    .scrollIntoView()
    .run();
}

/**
 * Follows the block at `pos` through every change made while something
 * slow (a picture upload) runs. `at()` answers where the block is now, or
 * null when it was removed or replaced (its start and end no longer hold
 * it). `stop()` stops following; it also stops by itself when the block
 * goes or the editor is destroyed. Whoever starts it calls `stop()` once
 * the slow work has settled (done, failed or cancelled).
 */
export function followBlock(
  editor: Editor,
  pos: number,
): { at: () => number | null; stop: () => void } {
  const node = editor.state.doc.nodeAt(pos);
  if (!node) return { at: () => null, stop: () => undefined };
  const type = node.type.name;
  let from = pos;
  let to = pos + node.nodeSize;
  let gone = false;
  let following = true;
  const stop = () => {
    if (!following) return;
    following = false;
    editor.off("transaction", onTransaction);
    editor.off("destroy", onDestroy);
  };
  function onDestroy() {
    gone = true;
    stop();
  }
  function onTransaction({
    transaction,
    appendedTransactions,
  }: {
    transaction: Transaction;
    appendedTransactions?: Transaction[];
  }) {
    // The change, then what plugins appended to it, in the order applied.
    for (const step of [transaction, ...(appendedTransactions ?? [])]) {
      if (gone || !step.docChanged) continue;
      // Something typed right before the block moves it; right after, not.
      from = step.mapping.map(from, 1);
      to = step.mapping.map(to, -1);
      if (to <= from) gone = true;
    }
    if (gone) stop();
  }
  editor.on("transaction", onTransaction);
  editor.on("destroy", onDestroy);
  return {
    at: () => {
      if (gone || editor.isDestroyed) return null;
      const found = editor.state.doc.nodeAt(from);
      return found?.type.name === type && found.nodeSize === to - from
        ? from
        : null;
    },
    stop,
  };
}

/** What the author reads when a picture's block went away during upload. */
export const PICTURE_NOT_PLACED =
  "The picture wasn't placed because its block was moved or removed.";

// ---------------------------------------------------------------------------
// Lists

const LIST_KINDS = new Set<string>([N.bulletList, N.orderedList, N.taskList]);

const LIST_KIND_WORDS: Record<string, string> = {
  [N.bulletList]: "a bulleted list",
  [N.orderedList]: "a numbered list",
  [N.taskList]: "a to-do list",
};

/**
 * Turns the list at `pos` (and only that list, not one inside or around
 * it) into bullets, numbers or to-dos. Its items become to-do items or
 * plain items to match; what they hold stays as it is. Answers why not,
 * in words for the author, when the list cannot become that kind.
 */
export function setListKind(
  editor: Editor,
  pos: number,
  kind: string,
): string | null {
  const words = LIST_KIND_WORDS[kind] ?? "that kind of list";
  let problem: string | null = null;
  change(editor, (tr) => {
    const list = tr.doc.nodeAt(pos);
    const { schema } = tr.doc.type;
    const listType = schema.nodes[kind];
    if (
      !list ||
      !listType ||
      !LIST_KINDS.has(list.type.name) ||
      !LIST_KINDS.has(kind) ||
      list.type === listType
    ) {
      return false;
    }
    const itemType =
      schema.nodes[kind === N.taskList ? N.taskItem : N.listItem]!;
    const items: PmNode[] = [];
    let fits = true;
    list.forEach((item) => {
      if (!itemType.validContent(item.content)) fits = false;
      else items.push(itemType.create(item.attrs, item.content, item.marks));
    });
    if (!fits) {
      problem =
        kind === N.taskList
          ? `This list can't become ${words} because an item holds blocks a to-do item can't.`
          : `This list can't become ${words} because an item holds blocks a list item can't.`;
      return false;
    }
    const next = listType.create(list.attrs, items, list.marks);
    const $pos = tr.doc.resolve(pos);
    if (
      !listType.validContent(next.content) ||
      !$pos.parent.canReplace(
        $pos.index(),
        $pos.index() + 1,
        Fragment.from(next),
      )
    ) {
      problem = `This list can't become ${words} where it is.`;
      return false;
    }
    // Only the node types change, so every position inside stays the same.
    const kept = tr.selection.toJSON();
    tr.replaceWith(pos, pos + list.nodeSize, next);
    try {
      tr.setSelection(Selection.fromJSON(tr.doc, kept));
    } catch {
      tr.setSelection(Selection.near(tr.doc.resolve(pos + 1)));
    }
    return true;
  });
  return problem;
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

/** Sets attributes on the timeline event that starts at `at`. */
export function setEventAttrsAt(
  editor: Editor,
  at: number,
  attrs: Record<string, unknown>,
) {
  change(editor, (tr) => {
    const event = tr.doc.nodeAt(at);
    if (event?.type.name !== N.timelineEvent) return false;
    tr.setNodeMarkup(at, undefined, { ...event.attrs, ...attrs });
    return true;
  });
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

/** The fewest and most columns the note format holds. */
export const MIN_COLUMNS = 2;
export const MAX_COLUMNS = 5;

/** Adds an empty column at the end; the others give it an equal share. */
export function addColumn(editor: Editor, pos: number) {
  change(editor, (tr) => {
    const columns = tr.doc.nodeAt(pos);
    if (columns?.type.name !== N.columns || columns.childCount >= MAX_COLUMNS) {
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
    if (columns?.type.name !== N.columns || columns.childCount <= MIN_COLUMNS) {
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
