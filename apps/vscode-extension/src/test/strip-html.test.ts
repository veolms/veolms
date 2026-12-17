import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { CheckReport } from "@veolms/code-checker";

import type { Attempt } from "../attempts.ts";
import {
  parseStripMessage,
  plainTask,
  stripHtml,
  type StripModel,
} from "../strip-html.ts";

const report = (passed: number, total: number): CheckReport => ({
  durationMs: 1,
  results: Array.from({ length: total }, (_, i) => ({
    id: `t${i}`,
    name: `t${i}`,
    hidden: false,
    passed: i < passed,
    ms: 1,
  })),
});
const row = (n: number, status: Attempt["status"]) => ({
  n,
  at: "2026-12-17T10:00:00.000Z",
  passed: 5,
  total: 8,
  status,
});
const finished = (
  status: Attempt["status"] = "confirmed",
): StripModel["state"] => ({
  phase: "finished",
  attempt: row(7, status) as Attempt,
  report: report(6, 8),
  status,
  folder: "/lab",
  entry: "server.js",
  showHiddenInputs: false,
});
const model = (over: Partial<StripModel> = {}): StripModel => ({
  kind: "Node.js",
  title: "Answer /health with JSON",
  task: "Reply to GET /health.",
  state: finished(),
  attempts: [row(7, "confirmed"), row(6, "waiting")],
  now: Date.parse("2026-12-17T10:00:30.000Z"),
  ...over,
});
const html = (m: StripModel) => stripHtml(m, "N0NCE", "vscode-resource:");

describe("strip html", () => {
  it('the strip shows "Run & check", "6 of 8 checks passed" and one bar segment per check', () => {
    const out = html(model());
    assert.match(out, /Run &amp; check/);
    assert.match(out, /Ctrl Enter/);
    assert.match(out, /<b>6 of 8<\/b><span>checks passed<\/span>/);
    assert.equal(out.match(/<i class="seg /g)?.length, 8);
    assert.equal(out.match(/class="seg x"/g)?.length, 2);
  });

  it('while running the button reads "Checking… 3 of 8" and is disabled', () => {
    const out = html(model({ state: { phase: "running", done: 3, total: 8 } }));
    assert.match(out, /<button[^>]*id="run"[^>]*disabled/);
    assert.match(out, /Checking… 3 of 8/);
    assert.equal(out.match(/<i class="seg /g)?.length, 8);
  });

  it('viewing an attempt shows "Restore attempt 5" and "Back to my code"', () => {
    const out = html(model({ viewing: 5 }));
    assert.match(out, /Restore attempt 5/);
    assert.match(out, /Back to my code/);
    assert.match(out, /Looking at attempt 5/);
    assert.doesNotMatch(out, /Run &amp; check/);
  });

  it("says plainly whether the attempt was sent", () => {
    assert.match(html(model()), /Sent to ProCodrr/);
    const off = html(model({ state: finished("waiting") }));
    assert.match(
      off,
      /You are offline\. This attempt is sent when you are back online\./,
    );
  });

  it("lists attempts newest first with score, time and sent state", () => {
    const out = html(model());
    assert.match(out, /Attempt 7 · 5\/8 · just now · sent/);
    assert.match(out, /Attempt 6 · 5\/8 · just now · not sent/);
    assert.ok(out.indexOf("Attempt 7 ·") < out.indexOf("Attempt 6 ·"));
  });

  it("the HTML has no remote URLs and a nonce on its only script", () => {
    const out = html(model({ title: "<b>x</b>" }));
    assert.doesNotMatch(out, /https?:\/\//);
    assert.match(out, /default-src 'none'/);
    assert.equal(out.match(/<script/g)?.length, 1);
    assert.match(out, /<script nonce="N0NCE">/);
    assert.doesNotMatch(out, /<b>x<\/b>/);
    assert.doesNotMatch(out, /style="/);
  });

  it("task text is plain: markdown symbols go, two lines stay", () => {
    assert.equal(
      plainTask("# Health\n\nReply to **GET** `/health`.\n- one\n- two"),
      "Health\nReply to GET /health.",
    );
  });

  it("an unknown or malformed attempt number from the strip is ignored", () => {
    const known = [1, 2];
    assert.deepEqual(parseStripMessage({ type: "view", n: 2 }, known), {
      type: "view",
      n: 2,
    });
    assert.deepEqual(parseStripMessage({ type: "run" }, known), {
      type: "run",
    });
    for (const bad of [
      null,
      "x",
      5,
      {},
      { type: "boom" },
      { type: "view" },
      { type: "view", n: 9 },
      { type: "restore", n: 1.5 },
      { type: "restore", n: "1" },
      { type: "view", n: NaN },
    ])
      assert.equal(parseStripMessage(bad, known), undefined);
  });
});
