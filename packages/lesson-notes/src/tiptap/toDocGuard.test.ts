import assert from "node:assert/strict";
import { test } from "node:test";
import { lessonNoteDocSchema, type LessonNoteDoc } from "@veolms/contracts";
import { fromDoc } from "./fromDoc.ts";
import { toDoc, toDocWithChanges } from "./toDoc.ts";
import type { TiptapNode } from "./types.ts";

const MEDIA_ID = "6f1d2c3b-4a59-4e7f-8a1b-2c3d4e5f6a7b";
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>';

const text = (value: string): TiptapNode => ({ type: "text", text: value });
const para = (value: string): TiptapNode => ({
  type: "paragraph",
  content: [text(value)],
});
const editorDoc = (...content: TiptapNode[]): TiptapNode => ({
  type: "doc",
  content,
});

/** The editor JSON as a note: it always passes the schema. */
function saved(json: TiptapNode) {
  const result = toDocWithChanges(json);
  const parsed = lessonNoteDocSchema.safeParse(result.doc);
  assert.equal(
    parsed.success,
    true,
    parsed.success ? "" : JSON.stringify(parsed.error.issues),
  );
  return result;
}

const paragraphText = (doc: LessonNoteDoc) =>
  doc.blocks.map((block) =>
    block.type === "paragraph"
      ? block.content.map((segment) => segment.text).join("")
      : block.type,
  );

test("toDoc turns a picture with no file, or two, into its words", () => {
  const { doc, changes } = saved(
    editorDoc(
      { type: "noteImage", attrs: { alt: "chart" } },
      {
        type: "noteImage",
        attrs: { mediaId: MEDIA_ID, svg: SVG, alt: "both" },
      },
      { type: "noteImage", attrs: { mediaId: "pending:3", alt: "" } },
      { type: "noteImage", attrs: { svg: "not a picture", alt: "" } },
    ),
  );
  assert.deepEqual(paragraphText(doc), ["chart", "both"]);
  assert.equal(changes.length, 4);
});

test("toDoc keeps a picture that is right", () => {
  const { doc, changes } = saved(
    editorDoc({ type: "noteImage", attrs: { mediaId: MEDIA_ID, alt: "ok" } }),
  );
  assert.equal(doc.blocks[0]?.type, "image");
  assert.deepEqual(changes, []);
});

test("toDoc turns embeds, bookmarks and equations the note refuses into text", () => {
  const { doc, changes } = saved(
    editorDoc(
      {
        type: "noteEmbed",
        attrs: { provider: "youtube", url: "https://vimeo.com/1" },
      },
      { type: "noteBookmark", attrs: { url: "", title: "Docs" } },
      {
        type: "noteBookmark",
        attrs: { url: "javascript:alert(1)", title: "" },
      },
      { type: "noteMath", attrs: { latex: "" } },
    ),
  );
  // A refused address stays only as words, never as a link.
  assert.deepEqual(paragraphText(doc), [
    "https://vimeo.com/1",
    "Docs",
    "javascript:alert(1)",
  ]);
  assert.equal(changes.length, 4);
});

test("toDoc drops a callout icon the note refuses and keeps the callout", () => {
  const { doc, changes } = saved(
    editorDoc(
      {
        type: "callout",
        attrs: { icon: "not one emoji", color: "blue_background", gap: 8 },
        content: [para("Inside")],
      },
      {
        type: "callout",
        attrs: { icon: "", color: "red_background", gap: 8 },
        content: [para("Also")],
      },
    ),
  );
  assert.deepEqual(
    doc.blocks.map((block) => block.type === "callout" && block.icon),
    [null, null],
  );
  assert.equal(changes.length, 2);
});

test("toDoc drops a link that is too long and keeps its words", () => {
  const href = `https://example.com/${"a".repeat(2100)}`;
  const { doc, changes } = saved(
    editorDoc({
      type: "paragraph",
      content: [
        {
          type: "text",
          text: "see",
          marks: [{ type: "link", attrs: { href } }],
        },
      ],
    }),
  );
  assert.deepEqual(doc.blocks, [
    { type: "paragraph", content: [{ type: "text", text: "see" }] },
  ]);
  assert.equal(changes.length, 1);
});

test("toDoc turns code that is too long into paragraphs of its text", () => {
  const code = "x".repeat(200_001);
  const { doc, changes } = saved(
    editorDoc({
      type: "codeBlock",
      attrs: { language: "js" },
      content: [text(code)],
    }),
  );
  assert.equal(doc.blocks[0]?.type, "paragraph");
  assert.equal(paragraphText(doc).join("").length, code.length);
  assert.equal(changes.length, 1);
});

test("toDoc opens more than five columns into their blocks", () => {
  const columns = Array.from({ length: 6 }, (_, index) => ({
    type: "column",
    content: [para(`col ${index + 1}`)],
  }));
  const { doc, changes } = saved(
    editorDoc({ type: "columns", attrs: {}, content: columns }),
  );
  assert.deepEqual(paragraphText(doc), [
    "col 1",
    "col 2",
    "col 3",
    "col 4",
    "col 5",
    "col 6",
  ]);
  assert.equal(changes.length, 1);
});

test("toDoc turns a table row wider than 50 cells into text, a row a line", () => {
  const cell = (value: string) => ({
    type: "tableCell",
    content: [para(value)],
  });
  const { doc, changes } = saved(
    editorDoc({
      type: "table",
      content: [
        {
          type: "tableRow",
          content: Array.from({ length: 51 }, (_, index) => cell(`c${index}`)),
        },
      ],
    }),
  );
  assert.equal(doc.blocks.length, 1);
  assert.equal(doc.blocks[0]?.type, "paragraph");
  assert.match(paragraphText(doc)[0] ?? "", /^c0\tc1\t/);
  assert.equal(changes.length, 1);
});

test("toDoc keeps the words of a list inside a table cell and says so", () => {
  const { doc, changes } = saved(
    editorDoc({
      type: "table",
      content: [
        {
          type: "tableRow",
          content: [
            {
              type: "tableCell",
              content: [
                para("Steps"),
                {
                  type: "bulletList",
                  content: [
                    { type: "listItem", content: [para("one")] },
                    { type: "listItem", content: [para("two")] },
                  ],
                },
              ],
            },
          ],
        },
      ],
    }),
  );
  const table = doc.blocks[0];
  assert.equal(table?.type, "table");
  assert.deepEqual(
    table?.type === "table" &&
      table.rows[0]?.cells[0]?.content.map((segment) => segment.text).join(""),
    "Steps\none\ntwo",
  );
  assert.equal(changes.length, 1);
});

test("toDoc on what the editor makes reports no changes", () => {
  const { changes } = saved(editorDoc(para("hello"), { type: "paragraph" }));
  assert.deepEqual(changes, []);
  assert.deepEqual(toDoc(editorDoc(para("hello"))).blocks.length, 1);
});

// ---------------------------------------------------------------------------
// Round trips the fixture does not cover.

function roundTrip(doc: LessonNoteDoc) {
  const back = toDoc(JSON.parse(JSON.stringify(fromDoc(doc))) as TiptapNode);
  assert.deepEqual(back, doc);
  assert.equal(lessonNoteDocSchema.safeParse(back).success, true);
}

const t = (value: string) => [{ type: "text" as const, text: value }];

test("round trip keeps nested lists", () => {
  roundTrip({
    schemaVersion: 1,
    blocks: [
      {
        type: "bulletList",
        items: [
          {
            type: "listItem",
            content: t("outer"),
            children: [
              {
                type: "orderedList",
                items: [
                  {
                    type: "listItem",
                    content: t("inner"),
                    children: [
                      {
                        type: "todoList",
                        items: [
                          {
                            type: "listItem",
                            content: t("deep"),
                            checked: true,
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  });
});

test("round trip keeps a toggle heading with children", () => {
  roundTrip({
    schemaVersion: 1,
    blocks: [
      {
        type: "heading",
        level: 2,
        id: "inside",
        toggle: true,
        open: true,
        content: t("Inside"),
        children: [
          { type: "paragraph", content: t("first") },
          {
            type: "heading",
            level: 3,
            id: "nested",
            toggle: false,
            content: t("Nested"),
          },
        ],
      },
    ],
  });
});

test("round trip keeps a callout with its own text and blocks inside", () => {
  roundTrip({
    schemaVersion: 1,
    blocks: [
      {
        type: "callout",
        icon: "💡",
        color: "yellow_background",
        gap: 12,
        content: t("Lead line"),
        children: [
          { type: "paragraph", content: t("more") },
          {
            type: "bulletList",
            items: [{ type: "listItem", content: t("x") }],
          },
        ],
      },
    ],
  });
});

test("round trip keeps line breaks inside a paragraph", () => {
  roundTrip({
    schemaVersion: 1,
    blocks: [{ type: "paragraph", content: t("one\ntwo\nthree") }],
  });
});
