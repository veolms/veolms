import assert from "node:assert/strict";
import { join } from "node:path";
import { describe, it } from "node:test";

import { createAnswerDocs } from "../answer-docs.ts";

const lab = {
  labKey: "site|a1",
  folder: "/lab",
  entry: "server.js",
  files: ["server.js", "util.js"],
};
const answer = [
  { path: "util.js", content: "U" },
  { path: "server.js", content: "S" },
  { path: "solution-notes.md", content: "N" },
];

function setup() {
  const diffs: Array<[{ scheme: string; path: string }, string, string]> = [];
  let picks: string[] = [];
  const docs = createAnswerDocs({
    scheme: "procodrr-answer",
    openDiff: async (l, r, t) => void diffs.push([l, r, t]),
    pickFile: async (paths) => ((picks = paths), paths[0]),
  });
  return { docs, diffs, picks: () => picks };
}

describe("answer docs", () => {
  it("opens the entry first, answer on the left and the learner's file on the right", async () => {
    const s = setup();
    assert.equal(await s.docs.compare(lab, answer, "u1"), true);
    const [left, right, title] = s.diffs[0]!;
    assert.equal(left.scheme, "procodrr-answer");
    assert.match(left.path, /\/server\.js$/);
    assert.equal(right, join("/lab", "server.js"));
    assert.equal(title, "server.js (answer ↔ your code)");
    assert.equal(s.docs.text(left.path), "S");
  });

  it("never compares a file that is not in the lab's file list", async () => {
    const s = setup();
    await s.docs.compare(lab, answer, "u1");
    assert.deepEqual(s.picks(), ["util.js"]);
    assert.equal(s.diffs.length, 2);
    assert.ok(s.diffs.every(([l]) => !l.path.includes("solution-notes")));
  });

  it("says false when no answer file matches", async () => {
    const s = setup();
    const ok = await s.docs.compare(
      lab,
      [{ path: "solution-notes.md", content: "N" }],
      "u1",
    );
    assert.equal(ok, false);
    assert.equal(s.diffs.length, 0);
  });

  it("gives empty text for an unknown path", () => {
    assert.equal(setup().docs.text("/nope/server.js"), "");
  });

  it("two accounts get different paths for one lab", async () => {
    const a = setup();
    const b = setup();
    await a.docs.compare(lab, answer, "u1");
    await b.docs.compare(lab, answer, "u2");
    assert.notEqual(a.diffs[0]![0].path, b.diffs[0]![0].path);
  });

  it("after clear an answer path reads empty", async () => {
    const s = setup();
    await s.docs.compare(lab, answer, "u1");
    const path = s.diffs[0]![0].path;
    s.docs.clear();
    assert.equal(s.docs.text(path), "");
  });

  it("a clear during the pick means nothing of that account opens afterwards", async () => {
    const diffs: string[] = [];
    const docs = createAnswerDocs({
      scheme: "procodrr-answer",
      openDiff: async (l) => void diffs.push(l.path),
      pickFile: async (paths) => (docs.clear(), paths[0]),
    });
    assert.equal(await docs.compare(lab, answer, "u1"), false);
    assert.equal(diffs.length, 1); // only the entry, opened before the pick
    for (const p of diffs) assert.equal(docs.text(p), "");
    assert.equal(docs.text(diffs[0]!.replace("server.js", "util.js")), "");
  });
});
