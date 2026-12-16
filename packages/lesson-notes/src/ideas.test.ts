import assert from "node:assert/strict";
import { test } from "node:test";
import {
  lessonNoteDocSchema,
  type LessonNoteDoc,
  type NoteBlock,
} from "@veolms/contracts";
import {
  countWords,
  ideaFromHeading,
  NOTE_IDEA_WORD_HINT,
  noteHasIdeaBlocks,
  noteHasIdeas,
  noteIdeaNumbers,
} from "./ideas.ts";

const para = (text: string): NoteBlock => ({
  type: "paragraph",
  content: [{ type: "text", text }],
});
const idea = (id: string, children: NoteBlock[] = [para("x")]): NoteBlock => ({
  type: "idea",
  id,
  question: [{ type: "text", text: id }],
  children,
});
const timeline: NoteBlock = {
  type: "timeline",
  events: [
    { when: "1", icon: "start", content: [] },
    { when: "2", icon: "fork", content: [] },
  ],
};
const doc = (...blocks: NoteBlock[]): LessonNoteDoc => ({
  schemaVersion: 1,
  blocks,
});

test("noteIdeaNumbers numbers only top-level ideas, and the total counts them", () => {
  const numbers = noteIdeaNumbers(
    doc(para("intro"), idea("a"), timeline, idea("b"), idea("c")),
  );
  assert.deepEqual(
    [...numbers.byId],
    [
      ["a", 1],
      ["b", 2],
      ["c", 3],
    ],
  );
  assert.equal(numbers.total, 3);
  assert.equal(noteIdeaNumbers(doc(para("x"))).total, 0);
});

test("noteHasIdeas is false when the only idea-like block is a timeline", () => {
  assert.equal(noteHasIdeas(doc(timeline)), false);
  assert.equal(noteHasIdeas(doc(para("x"), idea("a"))), true);
  assert.equal(
    noteHasIdeas(
      doc({ type: "toggle", summary: [], open: false, children: [timeline] }),
    ),
    false,
  );
});

test("noteHasIdeaBlocks is true for a timeline inside a toggle", () => {
  assert.equal(
    noteHasIdeaBlocks(
      doc({ type: "toggle", summary: [], open: false, children: [timeline] }),
    ),
    true,
  );
  assert.equal(noteHasIdeaBlocks(doc(idea("a"))), true);
  assert.equal(noteHasIdeaBlocks(doc(para("x"))), false);
});

test("countWords counts runs of non-whitespace", () => {
  assert.equal(countWords("  What is   a server? "), 4);
  assert.equal(countWords(""), 0);
  assert.equal(countWords("   \n\t "), 0);
  assert.equal(NOTE_IDEA_WORD_HINT, 35);
});

const heading = (
  id: string,
  level: 1 | 2 | 3,
  text = id,
  extra: { toggle?: boolean; children?: NoteBlock[] } = {},
): NoteBlock => ({
  type: "heading",
  level,
  id,
  toggle: extra.toggle ?? false,
  content: [{ type: "text", text }],
  ...(extra.children ? { children: extra.children } : {}),
});
const goDeeper = (summary: string, ...children: NoteBlock[]): NoteBlock => ({
  type: "toggle",
  summary: [{ type: "text", text: summary }],
  open: false,
  children,
});

test("ideaFromHeading takes the heading 2 up to the next heading 2; question and id come from the heading", () => {
  const blocks = [
    para("intro"),
    heading("what-is-a-server", 2, "What is a server?"),
    para("a"),
    para("b"),
    heading("next", 2),
    para("c"),
  ];
  const before = structuredClone(blocks);
  const out = ideaFromHeading(blocks, 1);
  assert.deepEqual(blocks, before);
  assert.deepEqual(out, [
    para("intro"),
    {
      type: "idea",
      id: "what-is-a-server",
      question: [{ type: "text", text: "What is a server?" }],
      children: [para("a"), para("b")],
    },
    heading("next", 2),
    para("c"),
  ]);
  assert.equal(
    lessonNoteDocSchema.safeParse({ schemaVersion: 1, blocks: out }).success,
    true,
  );
});

test("ideaFromHeading on a heading 1 stops at the next heading 1 but takes heading 2s and 3s", () => {
  const out = ideaFromHeading(
    [
      heading("one", 1),
      para("a"),
      heading("sub", 2),
      heading("subsub", 3),
      para("b"),
      heading("two", 1),
    ],
    0,
  );
  assert.deepEqual(out, [
    {
      type: "idea",
      id: "one",
      question: [{ type: "text", text: "one" }],
      children: [para("a"), heading("sub", 2), heading("subsub", 3), para("b")],
    },
    heading("two", 1),
  ]);
});

test("ideaFromHeading stops at the next idea and at the end of the note", () => {
  const stopped = ideaFromHeading([heading("a", 2), para("x"), idea("b")], 0);
  assert.equal(stopped?.length, 2);
  assert.equal(stopped?.[1]?.type, "idea");
  assert.equal((stopped?.[1] as { id: string }).id, "b");
  const toEnd = ideaFromHeading([heading("a", 2), para("x"), para("y")], 0);
  assert.equal(toEnd?.length, 1);
  assert.equal((toEnd?.[0] as { children: unknown[] }).children.length, 2);
});

test("ideaFromHeading makes a trailing ' Go Deeper ' toggle the fold; another toggle stays a child", () => {
  const withFold = ideaFromHeading(
    [heading("a", 2), para("x"), goDeeper(" Go Deeper ", para("more"))],
    0,
  );
  assert.deepEqual(withFold, [
    {
      type: "idea",
      id: "a",
      question: [{ type: "text", text: "a" }],
      children: [para("x")],
      deeper: [para("more")],
    },
  ]);
  const other = goDeeper("Mistakes people make", para("m"));
  const kept = ideaFromHeading([heading("a", 2), para("x"), other], 0);
  assert.deepEqual((kept?.[0] as { children: unknown[] }).children, [
    para("x"),
    other,
  ]);
  assert.equal("deeper" in (kept?.[0] ?? {}), false);
});

test("ideaFromHeading stops at a Recap heading 2 and a 'Mistakes' toggle heading 2", () => {
  const recap = heading("recap", 2, "Recap");
  const mistakes = heading("mistakes", 2, "Mistakes", {
    toggle: true,
    children: [para("m")],
  });
  for (const stop of [recap, mistakes]) {
    const out = ideaFromHeading(
      [heading("one", 1), para("a"), heading("sub", 2), para("b"), stop],
      0,
    );
    assert.equal(out?.length, 2);
    assert.deepEqual(out?.[1], stop);
    assert.equal((out?.[0] as { children: unknown[] }).children.length, 3);
  }
});

test("ideaFromHeading gives an empty heading one empty paragraph", () => {
  const out = ideaFromHeading([heading("a", 2)], 0);
  assert.deepEqual((out?.[0] as { children: unknown[] }).children, [
    { type: "paragraph", content: [] },
  ]);
  assert.equal(
    lessonNoteDocSchema.safeParse({ schemaVersion: 1, blocks: out }).success,
    true,
  );
});

test("ideaFromHeading returns null for a heading 3, a toggle heading, a paragraph or a bad index", () => {
  const blocks = [
    heading("h3", 3),
    heading("t", 2, "t", { toggle: true, children: [para("x")] }),
    para("p"),
  ];
  assert.equal(ideaFromHeading(blocks, 0), null);
  assert.equal(ideaFromHeading(blocks, 1), null);
  assert.equal(ideaFromHeading(blocks, 2), null);
  assert.equal(ideaFromHeading(blocks, 3), null);
  assert.equal(ideaFromHeading(blocks, -1), null);
});

test("ideaFromHeading stops an h1 idea at loosely named end parts", () => {
  const names = ["Mistakes to avoid", "Common mistakes", "Recap:", "Recap"];
  for (const name of names) {
    const stop = heading("end", 2, name);
    const out = ideaFromHeading(
      [heading("one", 1), para("a"), heading("sub", 2), para("b"), stop],
      0,
    );
    assert.equal(out?.length, 2, name);
    assert.deepEqual(out?.[1], stop, name);
    assert.equal((out?.[0] as { children: unknown[] }).children.length, 3);
  }
  const kept = ideaFromHeading(
    [heading("one", 1), heading("sub", 2, "Check yourself!"), para("b")],
    0,
  );
  assert.equal(kept?.length, 3);
  assert.equal(kept?.[1]?.type, "heading");
});

test("ideaFromHeading: a lone Go deeper toggle gives an empty paragraph plus the fold", () => {
  const out = ideaFromHeading(
    [heading("a", 2), goDeeper("Go deeper", para("m"))],
    0,
  );
  assert.deepEqual(out?.[0], {
    type: "idea",
    id: "a",
    question: [{ type: "text", text: "a" }],
    children: [{ type: "paragraph", content: [] }],
    deeper: [para("m")],
  });
});

test("ideaFromHeading: an empty Go deeper toggle stays a child", () => {
  const empty = goDeeper("Go deeper");
  const out = ideaFromHeading([heading("a", 2), para("x"), empty], 0);
  assert.deepEqual((out?.[0] as { children: unknown[] }).children, [
    para("x"),
    empty,
  ]);
  assert.equal("deeper" in (out?.[0] ?? {}), false);
});
