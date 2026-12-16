import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { LessonNoteDoc } from "@veolms/contracts";
import {
  childBlockLists,
  LESSON_NOTE_MAX_DEPTH,
  noteDocDepth,
  newHeadingId,
  noteByteSize,
  noteHeadings,
  noteHasLinkBlocks,
  noteLinkRefs,
  noteMediaIds,
  notePlainText,
  withFreshHeadingIds,
} from "./doc.ts";

const allBlocks = JSON.parse(
  readFileSync(new URL("../fixtures/all-blocks.json", import.meta.url), "utf8"),
) as LessonNoteDoc;

test('newHeadingId("Event loop", new Set(["event-loop"])) returns "event-loop-2"', () => {
  assert.equal(
    newHeadingId("Event loop", new Set(["event-loop"])),
    "event-loop-2",
  );
  assert.equal(newHeadingId("Event loop", new Set()), "event-loop");
  assert.equal(
    newHeadingId("Event loop", new Set(["event-loop", "event-loop-2"])),
    "event-loop-3",
  );
  assert.equal(
    newHeadingId("  Q1. What's   Node.js? ", new Set()),
    "q1-whats-node-js",
  );
  assert.equal(newHeadingId("Café crème", new Set()), "cafe-creme");
  assert.equal(newHeadingId("नमस्ते", new Set()), "section");
  assert.ok(newHeadingId("x".repeat(300), new Set()).length <= 80);
});

test("noteMediaIds finds image ids and ignores svg images", () => {
  assert.deepEqual(noteMediaIds(allBlocks), [
    "6f1c2a0e-3b4d-4c5e-9f60-718293a4b5c6",
  ]);
  const nested: LessonNoteDoc = {
    schemaVersion: 1,
    blocks: [
      {
        type: "toggle",
        open: false,
        summary: [],
        children: [
          {
            type: "image",
            mediaId: "a",
            alt: "",
            caption: [],
            width: 1,
            align: "center",
          },
          {
            type: "image",
            mediaId: "a",
            alt: "",
            caption: [],
            width: 1,
            align: "center",
          },
        ],
      },
      {
        type: "bulletList",
        items: [
          {
            type: "listItem",
            content: [],
            children: [
              {
                type: "image",
                mediaId: "b",
                alt: "",
                caption: [],
                width: 1,
                align: "center",
              },
            ],
          },
        ],
      },
    ],
  };
  assert.deepEqual(noteMediaIds(nested), ["a", "b"]);
});

test("noteHeadings lists headings in order with their text", () => {
  assert.deepEqual(noteHeadings(allBlocks), [
    { id: "how-tea-is-made", level: 1, text: "How tea is made" },
    { id: "steeping", level: 2, text: "Steeping" },
    { id: "water", level: 3, text: "Water" },
  ]);
});

test("notePlainText holds the words of every block", () => {
  const text = notePlainText(allBlocks);
  for (const words of [
    "How tea is made",
    "Leaves are picked, rolled",
    "Three minutes is enough.",
    "Not boiled twice",
    "Why cool water?",
    "Use a lid.",
    "setTimeout",
    "Minutes",
    "Beside the square.",
    "The pot we use",
    "A short history of tea",
  ]) {
    assert.ok(text.includes(words), `missing ${words}`);
  }
  assert.ok(!text.includes("<svg"));
});

test("noteByteSize counts UTF-8 bytes of the JSON", () => {
  const doc: LessonNoteDoc = {
    schemaVersion: 1,
    blocks: [{ type: "paragraph", content: [{ type: "text", text: "é" }] }],
  };
  assert.equal(
    noteByteSize(doc),
    Buffer.byteLength(JSON.stringify(doc), "utf8"),
  );
});

test("noteDocDepth reads block nesting of untrusted input without recursion", () => {
  assert.equal(noteDocDepth(allBlocks) <= LESSON_NOTE_MAX_DEPTH, true);
  assert.equal(noteDocDepth(null), 0);
  assert.equal(noteDocDepth("text"), 0);
  assert.equal(noteDocDepth({ schemaVersion: 1, blocks: [] }), 0);

  // Toggles inside toggles: each is one level deeper.
  const nested = (levels: number) => {
    let block: Record<string, unknown> = { type: "divider" };
    for (let i = 1; i < levels; i += 1) {
      block = { type: "toggle", summary: [], open: true, children: [block] };
    }
    return { schemaVersion: 1, blocks: [block] };
  };
  assert.equal(noteDocDepth(nested(1)), 1);
  assert.equal(noteDocDepth(nested(32)), 32);
  assert.equal(noteDocDepth(nested(33)), 33);

  // A list item's and a column's children count one level each.
  assert.equal(
    noteDocDepth({
      blocks: [
        {
          type: "bulletList",
          items: [
            { type: "listItem", content: [], children: [{ type: "divider" }] },
          ],
        },
      ],
    }),
    2,
  );

  // Far deeper than the stack allows, by any key: no throw.
  let deep: unknown = {};
  for (let i = 0; i < 200_000; i += 1) deep = { children: [deep] };
  assert.equal(noteDocDepth({ blocks: [deep] }) > LESSON_NOTE_MAX_DEPTH, true);
  let arrays: unknown = [];
  for (let i = 0; i < 200_000; i += 1) arrays = [arrays];
  assert.equal(
    noteDocDepth({ blocks: [{ type: "paragraph", content: arrays }] }),
    Infinity,
  );

  // A getter that throws is not a crash.
  const hostile = {
    get blocks() {
      throw new Error("boom");
    },
  };
  assert.equal(noteDocDepth(hostile), Infinity);
});

test("withFreshHeadingIds renames headings whose ids the page already has", () => {
  const doc: LessonNoteDoc = {
    schemaVersion: 1,
    blocks: [
      {
        type: "heading",
        level: 1,
        id: "intro",
        toggle: false,
        content: [{ type: "text", text: "Intro" }],
      },
      {
        type: "toggle",
        summary: [],
        open: false,
        children: [
          {
            type: "heading",
            level: 2,
            id: "setup",
            toggle: false,
            content: [{ type: "text", text: "Setup" }],
          },
        ],
      },
    ],
  };
  const fresh = withFreshHeadingIds(doc, new Set(["intro", "other"]));
  assert.deepEqual(
    noteHeadings(fresh).map((heading) => heading.id),
    ["intro-2", "setup"],
  );
  // The document passed in is left as it was.
  assert.deepEqual(
    noteHeadings(doc).map((heading) => heading.id),
    ["intro", "setup"],
  );
});

test("noteLinkRefs lists quiz and lab blocks in document order with their paths", () => {
  const quizId = "6f1c2a0e-3b4d-4c5e-9f60-718293a4b5c6";
  const assignmentId = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
  const doc: LessonNoteDoc = {
    schemaVersion: 1,
    blocks: [
      { type: "quiz", quizId },
      { type: "divider" },
      {
        type: "toggle",
        summary: [],
        open: false,
        children: [{ type: "lab", assignmentId }],
      },
    ],
  };
  assert.deepEqual(noteLinkRefs(doc), [
    { kind: "quiz", id: quizId, path: "/blocks/0" },
    { kind: "lab", id: assignmentId, path: "/blocks/2/children/0" },
  ]);
  assert.equal(noteHasLinkBlocks(doc), true);
  assert.equal(
    noteHasLinkBlocks({ schemaVersion: 1, blocks: [{ type: "quiz", quizId }] }),
    true,
  );
  assert.equal(
    noteHasLinkBlocks({
      schemaVersion: 1,
      blocks: [{ type: "lab", assignmentId }],
    }),
    true,
  );
  assert.equal(noteHasLinkBlocks(allBlocks), false);
  assert.deepEqual(noteLinkRefs(allBlocks), []);
});

const T = (text: string) => ({ type: "text" as const, text });
const MEDIA = "6f1c2a0e-3b4d-4c5e-9f60-718293a4b5c6";
const SVG_PIC = '<svg xmlns="http://www.w3.org/2000/svg"></svg>';
const ideaDoc = (): LessonNoteDoc => ({
  schemaVersion: 1,
  blocks: [
    {
      type: "heading",
      level: 2,
      id: "before",
      toggle: false,
      content: [T("Before")],
    },
    {
      type: "idea",
      id: "what-is-a-server",
      question: [T("What is a server?")],
      children: [
        { type: "paragraph", content: [T("A computer that answers.")] },
        {
          type: "timeline",
          events: [
            {
              when: "2009",
              icon: "start",
              picture: { mediaId: MEDIA, alt: "logo" },
              content: [T("Node.js is born")],
            },
            {
              when: "2010",
              icon: "package",
              picture: { mediaId: MEDIA, alt: "logo again" },
              content: [T("npm arrives")],
            },
          ],
        },
      ],
      deeper: [{ type: "paragraph", content: [T("More detail.")] }],
    },
    {
      type: "heading",
      level: 2,
      id: "after",
      toggle: false,
      content: [T("After")],
    },
  ],
});

test("childBlockLists of an idea is children then deeper; a timeline has none", () => {
  const idea = ideaDoc().blocks[1]!;
  if (idea.type !== "idea") assert.fail();
  assert.deepEqual(childBlockLists(idea), [idea.children, idea.deeper]);
  const { deeper: _deeper, ...withoutFold } = idea;
  assert.deepEqual(childBlockLists(withoutFold), [idea.children]);
  assert.deepEqual(childBlockLists(idea.children[1]!), []);
});

test("noteHeadings lists an idea as a level 1 heading between the headings around it", () => {
  assert.deepEqual(noteHeadings(ideaDoc()), [
    { id: "before", level: 2, text: "Before" },
    { id: "what-is-a-server", level: 1, text: "What is a server?" },
    { id: "after", level: 2, text: "After" },
  ]);
});

test("noteMediaIds lists a timeline picture once, in document order", () => {
  assert.deepEqual(noteMediaIds(ideaDoc()), [MEDIA]);
  const doc = ideaDoc();
  doc.blocks.unshift({
    type: "timeline",
    events: [
      {
        when: "1",
        icon: "start",
        picture: { svg: SVG_PIC, alt: "" },
        content: [],
      },
      { when: "2", icon: "fork", content: [] },
    ],
  });
  assert.deepEqual(noteMediaIds(doc), [MEDIA]);
});

test("noteDocDepth counts nesting under deeper keys like children", () => {
  let nested: unknown = { type: "paragraph", content: [] };
  for (let level = 0; level < 40; level += 1) {
    nested = { type: "idea", children: [], deeper: [nested] };
  }
  assert.equal(noteDocDepth({ schemaVersion: 1, blocks: [nested] }) > 32, true);
});

test("withFreshHeadingIds gives a new id to an idea whose id is taken", () => {
  const fresh = withFreshHeadingIds(ideaDoc(), new Set(["what-is-a-server"]));
  const idea = fresh.blocks[1]!;
  assert.equal(idea.type === "idea" ? idea.id : null, "what-is-a-server-2");
});

test("notePlainText gives an idea's question, children, fold, then events as when: line", () => {
  assert.equal(
    notePlainText(ideaDoc()),
    [
      "Before",
      "What is a server?",
      "A computer that answers.",
      "2009: Node.js is born",
      "2010: npm arrives",
      "More detail.",
      "After",
    ].join("\n"),
  );
});
