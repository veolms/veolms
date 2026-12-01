import assert from "node:assert/strict";
import { test } from "node:test";

import {
  canRedo,
  canUndo,
  commit,
  EMPTY_HISTORY,
  MAX_STEPS,
  redo,
  sealStep,
  undo,
} from "./history.ts";
import {
  clipRange,
  hasVideoEdits,
  moveClipEnd,
  NO_VIDEO_EDITS,
} from "./trim.ts";
import { NO_ADJUSTMENTS, NO_EDITS, type ImageEdits } from "./types.ts";

const bright = (brightness: number): ImageEdits => ({
  ...NO_EDITS,
  adjust: { ...NO_ADJUSTMENTS, brightness },
});

await test("undo and redo go back and forth, one step at a time", () => {
  let history = commit(commit(EMPTY_HISTORY, bright(1)), bright(2));
  history = undo(history);
  assert.equal(history.present.adjust.brightness, 1);
  history = undo(history);
  assert.equal(history.present, NO_EDITS);
  assert.ok(!canUndo(history) && canRedo(history));
  history = redo(redo(history));
  assert.equal(history.present.adjust.brightness, 2);
  assert.ok(!canRedo(history));
});

await test("a new edit after Undo forgets what could be redone", () => {
  const history = commit(undo(commit(EMPTY_HISTORY, bright(1))), bright(5));
  assert.ok(!canRedo(history));
  assert.equal(undo(history).present, NO_EDITS);
});

await test("a slider dragged through many values is one step", () => {
  let history = EMPTY_HISTORY;
  for (let i = 1; i <= 30; i += 1) {
    history = commit(history, bright(i), "brightness");
  }
  assert.equal(history.past.length, 1);
  assert.equal(undo(history).present, NO_EDITS);
  // Taken hold of again: a step of its own.
  history = commit(sealStep(history), bright(40), "brightness");
  assert.equal(history.past.length, 2);
  assert.equal(undo(history).present.adjust.brightness, 30);
});

await test("the same edits again are not a step", () => {
  const history = commit(EMPTY_HISTORY, bright(1));
  assert.equal(commit(history, history.present), history);
});

await test("only so many steps are kept", () => {
  let history = EMPTY_HISTORY;
  for (let i = 0; i < MAX_STEPS + 50; i += 1)
    history = commit(history, bright(i));
  assert.equal(history.past.length, MAX_STEPS);
});

await test("undo and redo at their ends do nothing", () => {
  assert.equal(undo(EMPTY_HISTORY), EMPTY_HISTORY);
  assert.equal(redo(EMPTY_HISTORY), EMPTY_HISTORY);
});

await test("a trim's ends never cross and keep a second between them", () => {
  let edits = moveClipEnd(NO_VIDEO_EDITS, "start", 4, 10);
  assert.deepEqual(clipRange(edits, 10), { start: 4, end: 10, length: 6 });
  edits = moveClipEnd(edits, "end", 2, 10);
  assert.deepEqual(clipRange(edits, 10), { start: 4, end: 5, length: 1 });
  edits = moveClipEnd(edits, "start", 99, 10);
  assert.equal(clipRange(edits, 10).start, 4);
});

await test("ends put back where they were are no trim", () => {
  let edits = moveClipEnd(NO_VIDEO_EDITS, "start", 3, 10);
  edits = moveClipEnd(edits, "end", 8, 10);
  assert.ok(hasVideoEdits(edits));
  edits = moveClipEnd(edits, "start", -5, 10);
  edits = moveClipEnd(edits, "end", 50, 10);
  assert.ok(!hasVideoEdits(edits));
  assert.ok(hasVideoEdits({ ...NO_VIDEO_EDITS, muted: true }));
});

await test("a clip shorter than a second can't be trimmed away", () => {
  const edits = moveClipEnd(NO_VIDEO_EDITS, "start", 5, 0.6);
  assert.equal(clipRange(edits, 0.6).length, 0.6);
});
