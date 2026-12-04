import assert from "node:assert/strict";
import { test } from "node:test";
import {
  JEV_CRITERIA,
  JEV_GAPS,
  jevFeedback,
  jevScoreToLevel,
} from "./written-scoring.ts";

await test("Jev's pick of what is missing becomes one plain sentence", () => {
  assert.match(jevFeedback(25, "unexplained")!, /idea is right.*own words/u);
  assert.match(jevFeedback(50, "incomplete")!, /part of the question/u);
  assert.match(jevFeedback(25, "inaccurate")!, /not accurate/u);
  assert.match(jevFeedback(0, "not_an_answer")!, /does not answer/u);
});

await test("full marks always read as praise, whatever Jev picked", () => {
  const praise = jevFeedback(100, "complete");
  assert.match(praise!, /Clear and correct/u);
  assert.equal(jevFeedback(100, "inaccurate"), praise);
  assert.equal(jevFeedback(100, null), praise);
});

await test("below full marks, 'nothing missing' gets a nudge, not praise", () => {
  const nudge = jevFeedback(75, "complete")!;
  assert.match(nudge, /more detail/u);
  assert.doesNotMatch(nudge, /Clear and correct/u);
});

await test("no pick, or one Jev was not offered, gives no sentence", () => {
  assert.equal(jevFeedback(50, null), null);
  assert.equal(jevFeedback(50, "toString"), null);
  assert.equal(jevFeedback(50, "made_up"), null);
});

await test("every option Jev is offered has its own sentence", () => {
  for (const gap of Object.keys(JEV_GAPS))
    assert.ok(jevFeedback(50, gap), `no sentence for ${gap}`);
});

await test("a right idea with no explanation sits on the partial-credit level", () => {
  // The second level from the bottom (25%) names the bare right idea, so
  // a correct one-liner earns some points instead of none.
  assert.match(JEV_CRITERIA[1]!, /right idea only stated/u);
  assert.equal(jevScoreToLevel(1), 25);
});

await test("a low score with 'nothing missing' is never called close", () => {
  // Jev may score 0 and still pick "complete"; the learner must not read
  // that they are near full marks.
  for (const level of [0, 25, 50] as const) {
    const sentence = jevFeedback(level, "complete")!;
    assert.doesNotMatch(sentence, /Close|full marks|Clear and correct/u);
  }
  assert.match(jevFeedback(75, "complete")!, /^Close/u);
});
