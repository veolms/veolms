import assert from "node:assert/strict";
import { test } from "node:test";
import { checkNoteDoc, type NoteDocCheck } from "./checkNoteDoc.ts";

function para(value: string) {
  return { type: "paragraph", content: [{ type: "text", text: value }] };
}
function doc(...blocks: unknown[]) {
  return { schemaVersion: 1, blocks };
}
function toggles(depth: number): unknown {
  let block: unknown = para("deep");
  for (let i = 0; i < depth; i += 1) {
    block = { type: "toggle", summary: [], open: false, children: [block] };
  }
  return doc(block);
}
function problem(result: NoteDocCheck) {
  return result.ok ? "ok" : result.problem;
}

test("checkNoteDoc accepts a valid note", () => {
  const result = checkNoteDoc(doc(para("Tea")), 500_000);
  assert.ok(result.ok);
});

test("checkNoteDoc refuses nesting deeper than 32 before reading the schema", () => {
  assert.equal(problem(checkNoteDoc(toggles(40), 500_000)), "too-deep");
});

test("checkNoteDoc refuses a missing document", () => {
  assert.equal(problem(checkNoteDoc(undefined, 500_000)), "missing");
});

test("checkNoteDoc refuses a document larger than maxBytes", () => {
  const big = doc(...Array.from({ length: 7 }, () => para("x".repeat(80_000))));
  assert.equal(problem(checkNoteDoc(big, 500_000)), "too-large");
});

test("checkNoteDoc refuses a javascript: link with issues", () => {
  const bad = doc({
    type: "paragraph",
    content: [
      {
        type: "text",
        text: "x",
        marks: [{ type: "link", href: "javascript:alert(1)" }],
      },
    ],
  });
  const result = checkNoteDoc(bad, 500_000);
  assert.ok(!result.ok && result.problem === "invalid");
  assert.ok(!result.ok && result.issues.length > 0);
  assert.ok(!result.ok && result.issues[0]!.path.startsWith("/blocks/0"));
});
