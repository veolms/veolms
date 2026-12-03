import assert from "node:assert/strict";
import { test } from "node:test";
import type { LessonNoteDoc, NoteBlock } from "@veolms/contracts";
import {
  countWords,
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
