import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { answerState, failedCount, hintRows, labPassed } from "../lab-help.ts";

const known = (o: object = {}) => ({
  failedAttempts: 0,
  passed: false,
  solutionAvailable: false,
  ...o,
});
const fail = { status: "waiting" as const, passed: 1, total: 3 };

describe("failedCount", () => {
  it("is the higher of the server's count and the local failed runs", () => {
    assert.equal(
      failedCount([fail, fail, fail], known({ failedAttempts: 1 })),
      3,
    );
    assert.equal(failedCount([fail, fail], known({ failedAttempts: 4 })), 4);
    assert.equal(failedCount([fail]), 1);
  });
  it("never counts a restored attempt or a run with no checks", () => {
    assert.equal(
      failedCount([
        { status: "local", passed: 0, total: 3 },
        { status: "waiting", passed: 0, total: 0 },
        { status: "waiting", passed: 3, total: 3 },
      ]),
      0,
    );
  });
});

describe("labPassed", () => {
  const server = (passed: number) => ({
    passed,
    total: 3,
    results: [],
    nodeVersion: null,
  });
  it("is the server's word, or a confirmed attempt that passed everything", () => {
    assert.equal(labPassed([], known({ passed: true })), true);
    assert.equal(labPassed([{ status: "confirmed", server: server(3) }]), true);
    assert.equal(
      labPassed([{ status: "confirmed", server: server(2) }]),
      false,
    );
    assert.equal(labPassed([{ status: "waiting" }]), false);
  });
});

describe("hintRows", () => {
  const hints = [0, 1, 3].map((n) => ({
    id: `h${n}`,
    body: `hint ${n}`,
    unlockAfterFailedSubmits: n,
  }));
  it("shows what failed attempts unlocked and counts down the rest", () => {
    assert.deepEqual(hintRows(hints, 1, false), [
      { n: 1, body: "hint 0" },
      { n: 2, body: "hint 1" },
      { n: 3, left: 2, counted: true },
    ]);
  });
  it("passing unlocks all", () => {
    assert.ok(hintRows(hints, 0, true).every((r) => r.body && !r.left));
  });

  it("hintRows says when a failed try is already counted", () => {
    const hints = [{ body: "a", unlockAfterFailedSubmits: 3 }];
    assert.deepEqual(hintRows(hints as never, 0, false), [{ n: 1, left: 3 }]);
    assert.deepEqual(hintRows(hints as never, 1, false), [
      { n: 1, left: 2, counted: true },
    ]);
  });
});

describe("answerState", () => {
  const help = (policy: string, after = 3) =>
    ({ policy, after, hasEditorial: false }) as never;
  it("none without a policy or when never", () => {
    assert.deepEqual(answerState(undefined, 9, true, undefined, true), {
      state: "none",
    });
    assert.deepEqual(answerState(help("never"), 9, true, undefined, true), {
      state: "none",
    });
  });
  it("always, or the server saying it is available, is ready", () => {
    assert.deepEqual(answerState(help("always"), 0, false, undefined, true), {
      state: "ready",
    });
    assert.deepEqual(
      answerState(
        help("after_pass"),
        0,
        false,
        known({ solutionAvailable: true }),
        true,
      ),
      { state: "ready" },
    );
  });
  it("after_pass waits for a pass", () => {
    assert.deepEqual(
      answerState(help("after_pass"), 5, false, undefined, true),
      {
        state: "locked",
        reason: "The answer opens when you pass.",
      },
    );
    assert.deepEqual(
      answerState(help("after_pass"), 0, true, undefined, true),
      {
        state: "ready",
      },
    );
  });
  it("after_failed_submits counts down, in plain words", () => {
    const p = help("after_failed_submits");
    assert.deepEqual(answerState(p, 1, false, undefined, true), {
      state: "locked",
      reason: "The answer opens after 2 more tries.",
    });
    assert.deepEqual(answerState(p, 2, false, undefined, true), {
      state: "locked",
      reason: "The answer opens after 1 more try.",
    });
    assert.deepEqual(answerState(p, 3, false, undefined, true), {
      state: "ready",
    });
    assert.deepEqual(answerState(p, 0, true, undefined, true), {
      state: "ready",
    });
  });
  it("ready but offline is offline; a locked one offline stays locked", () => {
    assert.deepEqual(answerState(help("always"), 0, false, undefined, false), {
      state: "offline",
    });
    assert.equal(
      answerState(help("after_pass"), 0, false, undefined, false).state,
      "locked",
    );
  });
});
