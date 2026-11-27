import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { LessonNoteDoc } from "@veolms/contracts";
import {
  newHeadingId,
  noteByteSize,
  noteHeadings,
  noteMediaIds,
  notePlainText,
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
