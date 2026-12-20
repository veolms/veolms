import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { LessonNoteDoc, NoteBlock, NoteInline } from "@veolms/contracts";
import { notePlainText } from "./doc.ts";
import { cutText, noteMarkdownDigest } from "./markdownDigest.ts";

const allBlocks = JSON.parse(
  readFileSync(new URL("../fixtures/all-blocks.json", import.meta.url), "utf8"),
) as LessonNoteDoc;

function text(value: string, marks?: NoteInline["marks"]): NoteInline {
  return { type: "text", text: value, ...(marks ? { marks } : {}) };
}
function para(value: string, marks?: NoteInline["marks"]): NoteBlock {
  return { type: "paragraph", content: [text(value, marks)] };
}
function heading(level: 1 | 2 | 3, value: string): NoteBlock {
  return {
    type: "heading",
    level,
    id: "h",
    toggle: false,
    content: [text(value)],
  };
}
function item(value: string, children?: NoteBlock[], checked?: boolean) {
  return {
    type: "listItem" as const,
    content: [text(value)],
    ...(checked === undefined ? {} : { checked }),
    ...(children ? { children } : {}),
  };
}
function row(...cells: string[]) {
  return { cells: cells.map((cell) => ({ content: [text(cell)] })) };
}
function image(alt: string, caption: string): NoteBlock {
  return {
    type: "image",
    svg: "<svg></svg>",
    alt,
    caption: caption ? [text(caption)] : [],
    width: 1,
    align: "center",
  };
}

const TEA_DOC: LessonNoteDoc = {
  schemaVersion: 1,
  blocks: [
    heading(2, "Steeping basics"),
    {
      type: "paragraph",
      content: [
        text("Always use "),
        text("fresh water", [{ type: "bold" }]),
        text(" for tea."),
      ],
    },
    {
      type: "bulletList",
      items: [
        item("Leaves", [
          { type: "orderedList", items: [item("Green"), item("Black")] },
        ]),
        item("Water"),
      ],
    },
    {
      type: "todoList",
      items: [item("Boil", undefined, true), item("Pour", undefined, false)],
    },
    { type: "quote", content: [text("Patience")] },
    {
      type: "callout",
      icon: "💡",
      color: "default",
      gap: 8,
      content: [text("Never boil green tea")],
      children: [para("Eighty degrees")],
    },
    { type: "code", language: "js", caption: [], wrap: false, code: "brew()" },
    {
      type: "table",
      headerRow: true,
      headerColumn: false,
      rows: [row("Tea", "Minutes"), row("Green", "2")],
    },
    image("  A small tea pot ", ""),
    image("", ""),
    { type: "divider" },
  ],
};

const LINK_DOC: LessonNoteDoc = {
  schemaVersion: 1,
  blocks: [
    para("x", [{ type: "link", href: "https://a.example" }, { type: "bold" }]),
    para("Thanks @tea_lover"),
  ],
};

test("noteMarkdownDigest keeps headings, paragraphs, lists, quotes, code and tables", () => {
  assert.equal(
    noteMarkdownDigest(TEA_DOC, 50_000),
    [
      "## Steeping basics",
      "Always use **fresh water** for tea.",
      "- Leaves\n  1. Green\n  2. Black\n- Water",
      "- [x] Boil\n- [ ] Pour",
      "> Patience",
      "> 💡 Never boil green tea\n>\n> Eighty degrees",
      "```js\nbrew()\n```",
      "| Tea | Minutes |\n| --- | --- |\n| Green | 2 |",
      "[A small tea pot]",
      "[Picture]",
      "---",
    ].join("\n\n"),
  );
});

test("noteMarkdownDigest writes a link around its marks and leaves mentions alone", () => {
  assert.equal(
    noteMarkdownDigest(LINK_DOC, 50_000),
    "[**x**](https://a.example)\n\nThanks @tea_lover",
  );
});

test("noteMarkdownDigest of a note with only empty paragraphs is empty", () => {
  assert.equal(
    noteMarkdownDigest({ schemaVersion: 1, blocks: [para("   ")] }, 50_000),
    "",
  );
});

test("noteMarkdownDigest nests code, italic and strike, escapes table pipes and reads embeds, bookmarks, math, columns and toggles", () => {
  const doc: LessonNoteDoc = {
    schemaVersion: 1,
    blocks: [
      para("c", [{ type: "strike" }, { type: "italic" }, { type: "code" }]),
      para("u", [
        { type: "underline" },
        { type: "color", value: "red" },
        { type: "inlineMath", latex: "x" },
      ]),
      {
        type: "table",
        headerRow: true,
        headerColumn: false,
        rows: [row("a|b"), row("c")],
      },
      { type: "embed", provider: "youtube", url: "https://youtu.be/abc" },
      {
        type: "bookmark",
        url: "https://b.example",
        title: "B",
        description: "",
      },
      {
        type: "bookmark",
        url: "https://c.example",
        title: "",
        description: "",
      },
      { type: "math", latex: "a^2" },
      { type: "toc" },
      {
        type: "columns",
        widths: [0.5, 0.5],
        gap: 8,
        stackOrder: "normal",
        columns: [
          { type: "column", children: [para("left")] },
          { type: "column", children: [para("right")] },
        ],
      },
      {
        type: "toggle",
        summary: [text("More")],
        open: false,
        children: [para("hidden")],
      },
    ],
  };
  assert.equal(
    noteMarkdownDigest(doc, 50_000),
    [
      "~~*`c`*~~",
      "u",
      "| a\\|b |\n| --- |\n| c |",
      "https://youtu.be/abc",
      "[B](https://b.example)",
      "https://c.example",
      "$$\na^2\n$$",
      "left",
      "right",
      "More",
      "hidden",
    ].join("\n\n"),
  );
});

test("noteMarkdownDigest reads every block type of the fixture without throwing", () => {
  const digest = noteMarkdownDigest(allBlocks, 50_000);
  assert.ok(digest.length > 0 && digest.length <= 50_000);
});

test("cutText cuts long text to the limit with an ellipsis and never splits a surrogate pair", () => {
  assert.equal(cutText("short", 20), "short");
  const cut = cutText("a".repeat(18) + "😀😀😀", 20);
  assert.ok(cut.length <= 20 && cut.endsWith("…"));
  assert.ok(!/[\uD800-\uDBFF]$/u.test(cut.slice(0, -1)));
});

test("quiz and lab blocks add nothing to the digest or the plain text", () => {
  const plain: LessonNoteDoc = { schemaVersion: 1, blocks: [para("Hello")] };
  const withLinks: LessonNoteDoc = {
    schemaVersion: 1,
    blocks: [
      para("Hello"),
      { type: "quiz", quizId: "6f1c2a0e-3b4d-4c5e-9f60-718293a4b5c6" },
      { type: "lab", assignmentId: "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d" },
    ],
  };
  assert.equal(
    noteMarkdownDigest(withLinks, 50_000),
    noteMarkdownDigest(plain, 50_000),
  );
  assert.equal(notePlainText(withLinks), notePlainText(plain));
});

test("an idea digests as ## question, its blocks, then Go deeper: and the fold; a timeline as - items", () => {
  const doc: LessonNoteDoc = {
    schemaVersion: 1,
    blocks: [
      {
        type: "idea",
        id: "what-is-a-server",
        question: [text("What is a server?")],
        children: [para("A computer that answers.")],
        deeper: [para("More detail.")],
      },
      {
        type: "timeline",
        events: [
          { when: "2009", icon: "start", content: [text("Node.js is born")] },
          { when: "2010", icon: "package", content: [text("npm arrives")] },
        ],
      },
    ],
  };
  assert.equal(
    noteMarkdownDigest(doc, 10_000),
    [
      "## What is a server?",
      "A computer that answers.",
      "Go deeper:",
      "More detail.",
      "- 2009: Node.js is born\n- 2010: npm arrives",
    ].join("\n\n"),
  );
});
