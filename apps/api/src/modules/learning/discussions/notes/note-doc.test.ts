import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  LessonNoteDoc,
  NoteBlock,
  NoteImageBlock,
} from "@veolms/contracts";
import type { AppError } from "../../../../lib/errors.ts";
import { noteDocColumns, parseLearnerNoteDoc } from "./note-doc.ts";

const PHOTO = "0b6f7f5e-8a51-4b1e-9e44-2f0f6c1c9a10";
const SVG = '<svg xmlns="http://www.w3.org/2000/svg"><circle r="4"/></svg>';

function para(text: string): NoteBlock {
  return { type: "paragraph", content: [{ type: "text", text }] };
}

function heading(text: string): NoteBlock {
  return {
    type: "heading",
    level: 2,
    id: "steeping-basics",
    toggle: false,
    content: [{ type: "text", text }],
  };
}

function image(fields: Partial<NoteImageBlock>): NoteBlock {
  return {
    type: "image",
    alt: "A picture",
    caption: [],
    width: 1,
    align: "center",
    ...fields,
  };
}

/** The shape of a document only: the check under test decides if it is one. */
function doc(...blocks: unknown[]): LessonNoteDoc {
  return { schemaVersion: 1, blocks: blocks as NoteBlock[] };
}

function toggles(depth: number): LessonNoteDoc {
  let block: unknown = para("deep");
  for (let i = 0; i < depth; i += 1) {
    block = { type: "toggle", summary: [], open: false, children: [block] };
  }
  return doc(block);
}

const JS_LINK_DOC = doc({
  type: "paragraph",
  content: [
    {
      type: "text",
      text: "click",
      marks: [{ type: "link", href: "javascript:alert(1)" }],
    },
  ],
});

const sevenParagraphsOf80k = Array.from({ length: 7 }, () =>
  para("x".repeat(80_000)),
);

await test("parseLearnerNoteDoc refuses a document over 500,000 bytes with NOTES_TOO_LARGE", () => {
  assert.throws(
    () => parseLearnerNoteDoc(doc(...sevenParagraphsOf80k)),
    (e: AppError) => e.statusCode === 413 && e.code === "NOTES_TOO_LARGE",
  );
});

await test("parseLearnerNoteDoc refuses hostile documents with NOTES_INVALID", () => {
  for (const hostile of [
    JS_LINK_DOC,
    doc({ type: "html", html: "<img onerror=x>" }),
    toggles(40),
    "not a document",
  ]) {
    assert.throws(
      () => parseLearnerNoteDoc(hostile),
      (e: AppError) => e.statusCode === 400 && e.code === "NOTES_INVALID",
    );
  }
});

await test("noteDocColumns gives the digest, the words and the raster picture ids", () => {
  const columns = noteDocColumns(
    doc(
      heading("Steeping basics"),
      para("Always use fresh water."),
      image({ mediaId: PHOTO, alt: "Leaves" }),
      image({ svg: SVG, alt: "A small tea pot" }),
    ),
  );
  assert.equal(
    columns.content,
    "## Steeping basics\n\nAlways use fresh water.\n\n[Leaves]\n\n[A small tea pot]",
  );
  assert.equal(
    columns.plainText,
    "Steeping basics\nAlways use fresh water.\nLeaves\nA small tea pot",
  );
  assert.deepEqual(columns.pictureIds, [PHOTO]);
});

await test("noteDocColumns refuses an empty note with NOTE_EMPTY", () => {
  assert.throws(
    () => noteDocColumns(doc(para("  "))),
    (e: AppError) => e.code === "NOTE_EMPTY",
  );
  assert.throws(
    () => noteDocColumns(doc(para("\u200B"))),
    (e: AppError) => e.code === "NOTE_EMPTY",
  );
});

await test("noteDocColumns keeps the words within 50,000 characters", () => {
  const columns = noteDocColumns(doc(para("x".repeat(60_000))));
  assert.ok(
    columns.content.length <= 50_000 && columns.plainText.length <= 50_000,
  );
});

const LINK_ID = "3c1d6b0e-52a4-4f0e-8d7b-9a1e2f3c4d5e";

const refusesWithNotesInvalid = (e: AppError) =>
  e.statusCode === 400 && e.code === "NOTES_INVALID";

await test("a personal note with a quiz block is refused", () => {
  assert.throws(
    () => parseLearnerNoteDoc(doc({ type: "quiz", quizId: LINK_ID })),
    refusesWithNotesInvalid,
  );
});

await test("a personal note with a lab block is refused", () => {
  assert.throws(
    () => parseLearnerNoteDoc(doc({ type: "lab", assignmentId: LINK_ID })),
    refusesWithNotesInvalid,
  );
});

await test("a personal note with a lab block inside a toggle is refused", () => {
  assert.throws(
    () =>
      parseLearnerNoteDoc(
        doc({
          type: "toggle",
          summary: [],
          open: false,
          children: [{ type: "lab", assignmentId: LINK_ID }],
        }),
      ),
    refusesWithNotesInvalid,
  );
});

await test("a personal note with an idea is refused with the ideas message", () => {
  assert.throws(
    () =>
      parseLearnerNoteDoc(
        doc({
          type: "idea",
          id: "what-is-a-server",
          question: [{ type: "text", text: "What is a server?" }],
          children: [para("A computer that answers.")],
        }),
      ),
    (e: AppError) =>
      refusesWithNotesInvalid(e) &&
      e.message === "Personal notes can't hold ideas or timelines.",
  );
});

await test("a personal note with a timeline inside a toggle is refused", () => {
  const event = (when: string) => ({
    when,
    icon: "start",
    content: [{ type: "text", text: "Something happened" }],
  });
  assert.throws(
    () =>
      parseLearnerNoteDoc(
        doc({
          type: "toggle",
          summary: [],
          open: false,
          children: [
            { type: "timeline", events: [event("2009"), event("2010")] },
          ],
        }),
      ),
    refusesWithNotesInvalid,
  );
});

await test("a personal note of plain blocks still parses", () => {
  const plain = doc(heading("Steeping basics"), para("Use fresh water."));
  assert.deepEqual(parseLearnerNoteDoc(plain), plain);
});
