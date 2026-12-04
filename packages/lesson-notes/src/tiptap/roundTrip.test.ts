import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { lessonNoteDocSchema, type LessonNoteDoc } from "@veolms/contracts";
import { fromNotionBlocks } from "../notion/fromNotionBlocks.ts";
import { resolveNoteImages } from "../notion/resolveNoteImages.ts";
import { fromDoc } from "./fromDoc.ts";
import { toDoc } from "./toDoc.ts";
import type { TiptapNode } from "./types.ts";

function fixture(name: string): unknown {
  return JSON.parse(
    readFileSync(new URL(`../../fixtures/${name}`, import.meta.url), "utf8"),
  );
}

const allBlocks = fixture("all-blocks.json") as LessonNoteDoc;

const p = (text: string) => ({
  type: "paragraph" as const,
  content: [{ type: "text" as const, text }],
});

test("tiptap round trip keeps every block", () => {
  const json = fromDoc(allBlocks);
  // The Tiptap side is plain JSON: it survives being written and read.
  const back = toDoc(JSON.parse(JSON.stringify(json)) as TiptapNode);
  assert.deepEqual(back, allBlocks);
  assert.equal(lessonNoteDocSchema.safeParse(back).success, true);
});

test("tiptap round trip keeps the optional fields the toolbar cannot set", () => {
  const doc: LessonNoteDoc = {
    schemaVersion: 1,
    blocks: [
      {
        type: "heading",
        level: 1,
        id: "big",
        toggle: true,
        color: "red",
        content: [{ type: "text", text: "Big" }],
      },
      {
        type: "toggle",
        open: true,
        color: "blue_background",
        summary: [],
        children: [],
      },
      {
        type: "quote",
        color: "purple",
        content: [],
        children: [p("Under the quote")],
      },
      {
        type: "bulletList",
        items: [
          {
            type: "listItem",
            color: "orange",
            checked: true,
            content: [{ type: "text", text: "Odd but allowed" }],
          },
        ],
      },
      {
        type: "todoList",
        items: [{ type: "listItem", content: [] }],
      },
      {
        type: "callout",
        icon: null,
        color: "gray_background",
        gap: 48,
        content: [],
        children: [],
      },
      {
        type: "code",
        language: "plain text",
        caption: [],
        wrap: true,
        code: "",
      },
      {
        type: "code",
        language: "python",
        caption: [],
        wrap: false,
        code: "a = 1\n\nb = 2\n",
      },
      {
        type: "table",
        headerRow: false,
        headerColumn: true,
        rows: [
          {
            cells: [
              {
                content: [
                  { type: "text", text: "line one\nline two" },
                  { type: "text", text: "!", marks: [{ type: "bold" }] },
                ],
              },
              { content: [] },
            ],
          },
        ],
      },
      {
        type: "columns",
        widths: [0.2, 0.3, 0.5],
        gap: 0,
        stackOrder: "reverse",
        columns: [
          { type: "column", children: [] },
          { type: "column", children: [p("middle")] },
          {
            type: "column",
            children: [
              {
                type: "image",
                svg: '<svg xmlns="http://www.w3.org/2000/svg"/>',
                alt: "",
                caption: [],
                width: 0.35,
                align: "right",
              },
            ],
          },
        ],
      },
      {
        type: "paragraph",
        content: [
          {
            type: "text",
            text: "two marks",
            marks: [
              { type: "color", value: "red" },
              { type: "color", value: "yellow_background" },
              { type: "code" },
              { type: "bold" },
            ],
          },
        ],
      },
      { type: "embed", provider: "vimeo", url: "https://vimeo.com/1" },
    ],
  };
  assert.equal(lessonNoteDocSchema.safeParse(doc).success, true);
  assert.deepEqual(toDoc(fromDoc(doc)), doc);
});

test("toDoc gives a heading without an id, or with a taken one, a new id", () => {
  const json: TiptapNode = {
    type: "doc",
    content: [
      {
        type: "heading",
        attrs: { level: 2, id: null },
        content: [{ type: "text", text: "Event loop" }],
      },
      {
        type: "heading",
        attrs: { level: 2, id: "event-loop" },
        content: [{ type: "text", text: "Kept" }],
      },
      {
        type: "heading",
        attrs: { level: 3, id: "event-loop" },
        content: [{ type: "text", text: "Copied heading" }],
      },
    ],
  };
  const doc = toDoc(json);
  const ids = doc.blocks.map((block) =>
    block.type === "heading" ? block.id : null,
  );
  // The id that was already there stays with its first heading.
  assert.deepEqual(ids, ["event-loop-2", "event-loop", "copied-heading"]);
  assert.equal(lessonNoteDocSchema.safeParse(doc).success, true);
});

test("toDoc reads what the editor writes: defaults, hard breaks, trailing empty lines", () => {
  const json: TiptapNode = {
    type: "doc",
    content: [
      {
        type: "paragraph",
        attrs: { color: null, textAlign: null },
        content: [
          { type: "text", text: "a" },
          { type: "hardBreak" },
          { type: "text", text: "b" },
          {
            type: "text",
            text: "link",
            marks: [
              { type: "link", attrs: { href: "javascript:alert(1)" } },
              { type: "textStyle", attrs: {} },
            ],
          },
        ],
      },
      { type: "codeBlock", attrs: { language: null } },
      {
        type: "columns",
        attrs: { widths: [0.5], gap: 16, stackOrder: "normal" },
        content: [
          { type: "column", content: [{ type: "paragraph" }] },
          { type: "column", content: [{ type: "paragraph" }] },
        ],
      },
      { type: "paragraph", attrs: { color: null } },
      { type: "paragraph" },
    ],
  };
  assert.deepEqual(toDoc(json), {
    schemaVersion: 1,
    blocks: [
      { type: "paragraph", content: [{ type: "text", text: "a\nblink" }] },
      {
        type: "code",
        language: "plain text",
        caption: [],
        wrap: false,
        code: "",
      },
      {
        type: "columns",
        widths: [0.5, 0.5],
        gap: 16,
        stackOrder: "normal",
        columns: [
          { type: "column", children: [] },
          { type: "column", children: [] },
        ],
      },
    ],
  });
});

test("a Notion paste survives the editor unchanged", () => {
  const imported = fromNotionBlocks(fixture("notion-page.blocks.json"));
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"/>';
  const doc = resolveNoteImages(
    imported.doc,
    new Map(imported.images.map((image) => [image.placeholderId, { svg }])),
  );
  assert.deepEqual(toDoc(fromDoc(doc)), doc);
});

test("tiptap round trip keeps quiz and lab blocks", () => {
  const doc: LessonNoteDoc = {
    schemaVersion: 1,
    blocks: [
      { type: "quiz", quizId: "6f1c2a0e-3b4d-4c5e-9f60-718293a4b5c6" },
      {
        type: "toggle",
        summary: [],
        open: false,
        children: [
          { type: "lab", assignmentId: "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d" },
        ],
      },
    ],
  };
  const back = toDoc(JSON.parse(JSON.stringify(fromDoc(doc))) as TiptapNode);
  assert.deepEqual(back, doc);
  assert.equal(lessonNoteDocSchema.safeParse(back).success, true);
});

test("tiptap round trip keeps ideas and timelines", () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"></svg>';
  const doc: LessonNoteDoc = {
    schemaVersion: 1,
    blocks: [
      {
        type: "idea",
        id: "what-is-a-server",
        question: [{ type: "text", text: "What is a server?" }],
        children: [p("A computer that answers.")],
        deeper: [p("More detail."), p("Even more.")],
      },
      {
        type: "idea",
        id: "what-is-a-client",
        question: [{ type: "text", text: "What is a client?" }],
        children: [p("It asks.")],
      },
      {
        type: "timeline",
        events: [
          {
            when: "2009",
            icon: "start",
            picture: { svg, alt: "A diagram" },
            content: [{ type: "text", text: "Node.js is born" }],
          },
          {
            when: "May 2015",
            icon: "merge",
            picture: {
              mediaId: "6f1c2a0e-3b4d-4c5e-9f60-718293a4b5c6",
              alt: "",
            },
            content: [
              { type: "text", text: "Two ", marks: [{ type: "bold" }] },
              { type: "text", text: "projects join" },
            ],
          },
          { when: "2018", icon: "milestone", content: [] },
        ],
      },
    ],
  };
  const back = toDoc(JSON.parse(JSON.stringify(fromDoc(doc))) as TiptapNode);
  assert.deepEqual(back, doc);
  assert.equal(lessonNoteDocSchema.safeParse(back).success, true);
});

const ideaNode = (
  id: string | null,
  question: string,
  rest: TiptapNode[],
): TiptapNode => ({
  type: "noteIdea",
  attrs: { id },
  content: [
    {
      type: "noteIdeaQuestion",
      ...(question ? { content: [{ type: "text", text: question }] } : {}),
    },
    ...rest,
  ],
});

test("toDoc drops a Go deeper fold that holds only a blank line", () => {
  const json: TiptapNode = {
    type: "doc",
    content: [
      ideaNode("what-is-a-server", "What is a server?", [
        p("It answers."),
        { type: "noteIdeaDeeper", content: [{ type: "paragraph" }] },
      ]),
    ],
  };
  const doc = toDoc(json);
  const idea = doc.blocks[0];
  assert.equal(idea?.type, "idea");
  assert.equal(idea?.type === "idea" && "deeper" in idea, false);
  assert.equal(lessonNoteDocSchema.safeParse(doc).success, true);
});

test("toDoc gives an idea without an id one from its question, and an empty question a valid one", () => {
  const json: TiptapNode = {
    type: "doc",
    content: [
      ideaNode(null, "What is a server?", [p("It answers.")]),
      ideaNode(null, "", [p("Not written yet.")]),
    ],
  };
  const doc = toDoc(json);
  const ids = doc.blocks.map((block) =>
    block.type === "idea" ? block.id : null,
  );
  assert.equal(ids[0], "what-is-a-server");
  assert.equal(typeof ids[1], "string");
  assert.notEqual(ids[1], ids[0]);
  assert.equal(lessonNoteDocSchema.safeParse(doc).success, true);
});

test("toDoc names an idea without an id from its whole question, unique among heading and idea ids, and changes no id already there", () => {
  const json: TiptapNode = {
    type: "doc",
    content: [
      ideaNode(null, "What is a server?", [p("It answers.")]),
      ideaNode("w", "Why servers?", [p("Kept.")]),
      {
        type: "heading",
        attrs: { level: 2, id: "what-is-a-server" },
        content: [{ type: "text", text: "Later heading" }],
      },
      ideaNode("section-3", "Old idea", [p("Kept too.")]),
    ],
  };
  const doc = toDoc(json);
  const ids = doc.blocks.map((block) =>
    block.type === "idea" || block.type === "heading" ? block.id : null,
  );
  assert.deepEqual(ids, [
    "what-is-a-server-2",
    "w",
    "what-is-a-server",
    "section-3",
  ]);
  assert.equal(lessonNoteDocSchema.safeParse(doc).success, true);
});

test("tiptap round trip keeps a code block's file name and line numbers", () => {
  const withBoth: LessonNoteDoc = {
    schemaVersion: 1,
    blocks: [
      {
        type: "code",
        language: "javascript",
        caption: [],
        wrap: false,
        code: "const a = 1;\nconst b = 2;",
        fileName: "math.js",
        lineNumbers: true,
      },
    ],
  };
  const reopened = toDoc(
    JSON.parse(JSON.stringify(fromDoc(withBoth))) as TiptapNode,
  );
  assert.deepEqual(reopened, withBoth);
});

test("a code block without a file name or line numbers stays without them", () => {
  const plain: LessonNoteDoc = {
    schemaVersion: 1,
    blocks: [
      {
        type: "code",
        language: "javascript",
        caption: [],
        wrap: false,
        code: "a = 1",
      },
    ],
  };
  const reopened = toDoc(
    JSON.parse(JSON.stringify(fromDoc(plain))) as TiptapNode,
  );
  assert.deepEqual(reopened, plain);
  const block = reopened.blocks[0] as unknown as Record<string, unknown>;
  assert.equal("fileName" in block, false);
  assert.equal("lineNumbers" in block, false);
  // An empty or blank name in the editor is dropped too.
  const blank = toDoc({
    type: "doc",
    content: [
      {
        type: "codeBlock",
        attrs: { language: "javascript", fileName: "  ", lineNumbers: false },
      },
    ],
  } as TiptapNode);
  const blankBlock = blank.blocks[0] as unknown as Record<string, unknown>;
  assert.equal("fileName" in blankBlock, false);
  assert.equal("lineNumbers" in blankBlock, false);
});
