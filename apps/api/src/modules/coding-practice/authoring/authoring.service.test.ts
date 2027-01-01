import assert from "node:assert/strict";
import { test } from "node:test";
import { labIdsInNote } from "./authoring.service.ts";

const A = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const B = "1a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const C = "2a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";

void test("labIdsInNote finds labs at the top, in toggles and in ideas, and ignores quizzes", () => {
  const doc = {
    schemaVersion: 1,
    blocks: [
      { type: "lab", assignmentId: A },
      { type: "quiz", quizId: C },
      {
        type: "toggle",
        summary: [],
        open: true,
        children: [{ type: "lab", assignmentId: B }],
      },
      {
        type: "idea",
        id: "an-idea",
        question: [],
        children: [],
        deeper: [{ type: "lab", assignmentId: C }],
      },
    ],
  };
  assert.deepEqual(labIdsInNote(doc), [A, B, C]);
});

void test("labIdsInNote gives nothing for a missing or unreadable note", () => {
  assert.deepEqual(labIdsInNote(null), []);
  assert.deepEqual(labIdsInNote({ blocks: "nope" }), []);
});
