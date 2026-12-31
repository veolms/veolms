import assert from "node:assert/strict";
import { test } from "node:test";
import type { LessonNoteDoc, NoteBlock } from "@veolms/contracts";
import { checkNoteDraft } from "./note-gate.ts";

const words = (text: string) => [{ type: "text" as const, text, marks: [] }];
const say = (text: string): NoteBlock => ({
  type: "paragraph",
  content: words(text),
});
const heading = (text: string, id = text.toLowerCase()): NoteBlock => ({
  type: "heading",
  level: 2,
  id,
  toggle: false,
  content: words(text),
});
const doc = (...blocks: NoteBlock[]): LessonNoteDoc => ({
  schemaVersion: 1,
  blocks,
});
const lines = [{ from: 0, to: 600, text: "Timers" }];
const source = { from: "0:10", to: "1:00" };
const check = (
  note: LessonNoteDoc,
  sections: { heading: string; source: typeof source }[] = [],
) => checkNoteDraft(note, sections, lines);

await test("each part of a note names its moment, also two of the same name", () => {
  const note = doc(
    heading("Timers", "a"),
    say("They run later."),
    heading("Example", "b"),
    heading("Example", "c"),
  );
  const parts = ["Timers", "Example"].map((name) => ({
    heading: name,
    source,
  }));
  const missing = check(note, parts);
  assert.equal(missing.errors.length, 1);
  assert.match(missing.errors[0]!.message, /"Example"/u);
  assert.equal(
    check(note, [...parts, { heading: " Example ", source }]).ok,
    true,
  );
});

await test("a note without headings names one moment for the whole", () => {
  assert.equal(check(doc(say("Short."))).ok, false);
  assert.equal(
    check(doc(say("Short.")), [{ heading: "The note", source }]).ok,
    true,
  );
});

await test("an empty note and code of an unknown language are errors", () => {
  assert.match(check(doc()).errors[0]!.message, /empty/u);
  const code: NoteBlock = {
    type: "code",
    language: " ",
    caption: [],
    wrap: false,
    code: "setTimeout(run)",
  };
  const found = check(doc(heading("Timers"), code), [
    { heading: "Timers", source },
  ]);
  assert.match(found.errors[0]!.message, /language/u);
});

await test("long ideas, long paragraphs and a long note without headings are warned about", () => {
  const long = (count: number) => say("word ".repeat(count).trim());
  const idea: NoteBlock = {
    type: "idea",
    id: "why",
    question: words("Why later?"),
    children: [long(36)],
  };
  const texts = (note: LessonNoteDoc, name: string) =>
    check(note, [{ heading: name, source }]).warnings.map(
      (issue) => issue.message,
    );
  assert.match(texts(doc(idea), "Why later?")[0]!, /36 words/u);
  assert.match(texts(doc(heading("Timers"), long(81)), "Timers")[0]!, /81/u);
  const flat = texts(
    doc(...Array.from({ length: 5 }, () => long(70))),
    "The note",
  );
  assert.equal(flat.length, 1);
  assert.match(flat[0]!, /heading/u);
});
