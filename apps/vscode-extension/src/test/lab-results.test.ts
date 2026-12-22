import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createLabResults, decorationFor, statusFor } from "../lab-results.ts";
import { LAB_SCHEME, type LabArgs } from "../tree-model.ts";

const args = (assignmentId = crypto.randomUUID()): LabArgs => ({
  site: "https://learn.example.com",
  courseId: crypto.randomUUID(),
  lessonId: crypto.randomUUID(),
  assignmentId,
});
const uri = (a: LabArgs, done = 0) =>
  `${LAB_SCHEME}:/${a.assignmentId}?done=${done}`;

describe("createLabResults", () => {
  it("remembers the last result per lab and the latest one overall", () => {
    const r = createLabResults();
    const a = args();
    const b = args();
    r.set(a, 1, 3);
    r.set(b, 3, 3);
    assert.equal(r.get(a.assignmentId)?.passed, 1);
    assert.equal(r.get(b.assignmentId)?.total, 3);
    assert.equal(r.latest()?.args.assignmentId, b.assignmentId);
    r.set(a, 2, 3);
    assert.equal(r.get(a.assignmentId)?.passed, 2);
    assert.equal(r.latest()?.args.assignmentId, a.assignmentId);
  });

  it("finds a lab whatever the letter case of its id", () => {
    const r = createLabResults();
    const a = args();
    r.set(a, 0, 1);
    assert.ok(r.get(a.assignmentId.toUpperCase()));
  });

  it("clear forgets a lab's local pass mark, and the latest when it is that lab's", () => {
    const r = createLabResults();
    const a = args();
    const b = args();
    r.set(a, 3, 3);
    r.set(b, 1, 3);
    let calls = 0;
    r.onChange(() => void calls++);
    r.clear(b.assignmentId);
    assert.equal(r.get(b.assignmentId), undefined);
    assert.equal(r.latest(), undefined);
    assert.equal(r.get(a.assignmentId)?.passed, 3);
    r.clear(b.assignmentId);
    assert.equal(calls, 1);
  });

  it("tells listeners on every result, and stops after they leave", () => {
    const r = createLabResults();
    let calls = 0;
    const stop = r.onChange(() => void calls++);
    r.set(args(), 0, 1);
    r.set(args(), 1, 1);
    stop();
    r.set(args(), 1, 1);
    assert.equal(calls, 2);
  });
});

describe("decorationFor", () => {
  it("shows the number of failing checks", () => {
    const r = createLabResults();
    const a = args();
    r.set(a, 1, 4);
    assert.deepEqual(decorationFor(uri(a), r), {
      badge: "3",
      tooltip: "3 checks failing",
    });
    // The lab's name keeps its colour.
    assert.equal(decorationFor(uri(a), r)?.color, undefined);
    r.set(a, 3, 4);
    assert.equal(decorationFor(uri(a), r)?.tooltip, "1 check failing");
  });

  it("never needs more than two characters", () => {
    const r = createLabResults();
    const a = args();
    r.set(a, 0, 250);
    assert.equal(decorationFor(uri(a), r)?.badge, "99");
  });

  it("adds no badge to a pass: the row's own green icon is the one mark", () => {
    const r = createLabResults();
    const a = args();
    assert.equal(decorationFor(uri(a, 1), r), undefined);
    r.set(a, 2, 2);
    assert.equal(decorationFor(uri(a, 0), r), undefined);
    assert.equal(decorationFor(uri(a, 1), r), undefined);
  });

  it("lets a fresh failing result win over an older done mark", () => {
    const r = createLabResults();
    const a = args();
    r.set(a, 0, 2);
    assert.equal(decorationFor(uri(a, 1), r)?.badge, "2");
  });

  it("shows nothing for an unknown lab, or another kind of address", () => {
    const r = createLabResults();
    const a = args();
    assert.equal(decorationFor(uri(a, 0), r), undefined);
    r.set(a, 0, 2);
    assert.equal(
      decorationFor(`file:///${a.assignmentId}?done=1`, r),
      undefined,
    );
    assert.equal(decorationFor("not a uri", r), undefined);
  });
});

describe("statusFor", () => {
  it("says what the latest result is, in a shape and a word", () => {
    const a = args();
    const r = createLabResults();
    assert.equal(statusFor(r.latest(), "ProCodrr"), undefined);
    r.set(a, 1, 3);
    assert.equal(
      statusFor(r.latest(), "ProCodrr")?.text,
      "$(error) ProCodrr: 2 checks failing",
    );
    r.set(a, 1, 2);
    assert.equal(
      statusFor(r.latest(), "ProCodrr")?.text,
      "$(error) ProCodrr: 1 check failing",
    );
    r.set(a, 2, 2);
    assert.equal(
      statusFor(r.latest(), "ProCodrr")?.text,
      "$(pass-filled) ProCodrr: lab passed",
    );
  });
});
