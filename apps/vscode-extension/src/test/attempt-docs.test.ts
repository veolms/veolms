import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

import type { CheckReport } from "@veolms/code-checker";
import type { CodingFile } from "@veolms/contracts";

import { createAttemptDocs, type DocsLab } from "../attempt-docs.ts";
import { createAttempts } from "../attempts.ts";
import { writeLabState } from "../lab-state.ts";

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

describe("attempt docs", () => {
  let dir: string;
  before(async () => void (dir = await mkdtemp(join(tmpdir(), "pc-ad-"))));
  after(async () => rm(dir, { recursive: true, force: true }));
  const lab: DocsLab = {
    labKey: "site|a1",
    folder: "/lab",
    entry: "server.js",
    versionId: "v1",
    showHiddenInputs: false,
  };

  function setup(
    current: CodingFile[],
    account?: (site: string) => Promise<string | undefined>,
    onSave?: () => void,
    onRead?: () => void,
  ) {
    const attempts = createAttempts(join(dir, String(Math.random())), account);
    const log: string[] = [];
    const lines: string[] = [];
    const written: Array<[string, string]> = [];
    const diffs: Array<[{ scheme: string; path: string }, string, string]> = [];
    let picks: string[] = [];
    const docs = createAttemptDocs({
      attempts,
      scheme: "procodrr-attempt",
      displayName: "ProCodrr",
      terminal: {
        show: () => void log.push("show"),
        clear: () => void log.push("clear"),
        write: (l) => void lines.push(...l),
      },
      saveFiles: async () => {
        log.push("save");
        onSave?.();
      },
      readFiles: async () => (onRead?.(), current),
      writeFile: async (_f, path, content) => {
        log.push("write");
        written.push([path, content]);
      },
      openDiff: async (l, r, t) => void diffs.push([l, r, t]),
      pickFile: async (paths) => ((picks = paths), paths[0]),
    });
    return { attempts, docs, log, lines, written, diffs, picks: () => picks };
  }

  it("restore saves the current code as a new attempt before writing the old files", async () => {
    const s = setup([{ path: "server.js", content: "now" }]);
    await s.attempts.add(
      lab.labKey,
      [{ path: "server.js", content: "old" }],
      report(5, 8),
      "v1",
    );
    await s.attempts.add(
      lab.labKey,
      [{ path: "server.js", content: "mid" }],
      report(6, 8),
      "v1",
    );
    await s.docs.restore(lab, 1);
    const list = await s.attempts.list(lab.labKey);
    assert.equal(list.length, 3);
    assert.equal(list[0]!.passed, 6); // carries the latest report
    assert.deepEqual(await s.attempts.files(lab.labKey, 3), [
      { path: "server.js", content: "now" },
    ]);
    assert.deepEqual(s.log, ["save", "write"]);
    assert.deepEqual(s.written, [["server.js", "old"]]);
  });

  it("restore keeps the current code in the account that asked, even if another signs in meanwhile", async () => {
    let who: string | undefined = "u1";
    const s = setup(
      [{ path: "server.js", content: "now" }],
      async () => who,
      () => void (who = "u2"), // B signs in while the folder is being saved
    );
    for (const text of ["old", "mid"])
      await s.attempts.add(
        lab.labKey,
        [{ path: "server.js", content: text }],
        report(5, 8),
        "v1",
        undefined,
        "u1",
      );
    await s.docs.restore(lab, 1);
    assert.deepEqual(s.written, [["server.js", "old"]]);
    assert.deepEqual(await s.attempts.list(lab.labKey), []); // u2's log is untouched
    assert.equal((await s.attempts.list(lab.labKey, "u1")).length, 3);
  });

  it("an open attempt document keeps showing the account's snapshot it was opened for", async () => {
    let who: string | undefined = "u1";
    const s = setup([], async () => who);
    await s.attempts.add(
      lab.labKey,
      [{ path: "server.js", content: "A's code" }],
      report(1, 1),
      "v1",
    );
    await s.docs.compare(lab, 1);
    const path = s.diffs[0]![0].path;
    who = "u2"; // B signs in and has an attempt 1 of their own
    await s.attempts.add(
      lab.labKey,
      [{ path: "server.js", content: "B's code" }],
      report(1, 1),
      "v1",
    );
    assert.equal(await s.docs.text(path), "A's code");
  });

  it("a Restore chosen for account A is refused once B is signed in, and writes nothing", async () => {
    let who: string | undefined = "u1";
    const s = setup([{ path: "server.js", content: "now" }], async () => who);
    await s.attempts.add(
      lab.labKey,
      [{ path: "server.js", content: "A's old" }],
      report(1, 1),
      "v1",
      { attemptId: "a-1", suiteHash: "h", status: "confirmed" },
    );
    const picked = { who: await s.attempts.who(lab.labKey), attemptId: "a-1" };
    // The same attempt, still A's: restored.
    assert.equal(await s.docs.restore(lab, 1, picked), true);
    assert.deepEqual(s.written, [["server.js", "A's old"]]);
    s.written.length = 0;
    who = "u2";
    await s.attempts.add(
      lab.labKey,
      [{ path: "server.js", content: "B's old" }],
      report(1, 1),
      "v1",
    );
    assert.equal(await s.docs.restore(lab, 1, picked), false);
    assert.deepEqual(s.written, []);
    assert.equal((await s.attempts.list(lab.labKey)).length, 1); // no backup in B's log
    // The attempt at that number is not the one that was chosen: refused too.
    who = "u1";
    assert.equal(
      await s.docs.restore(lab, 1, { ...picked, attemptId: "other" }),
      false,
    );
    assert.deepEqual(s.written, []);
  });

  it("a Restore is refused when the account changes while the code is being saved", async () => {
    let who: string | undefined = "u1";
    const s = setup(
      [{ path: "server.js", content: "now" }],
      async () => who,
      () => void (who = "u2"),
    );
    await s.attempts.add(
      lab.labKey,
      [{ path: "server.js", content: "old" }],
      report(1, 1),
      "v1",
      { attemptId: "a-1", suiteHash: "h", status: "confirmed" },
    );
    assert.equal(
      await s.docs.restore(lab, 1, { who: "u1", attemptId: "a-1" }),
      false,
    );
    assert.deepEqual(s.written, []);
  });

  it("a Restore writes nothing when the account changes while the current code is being kept", async () => {
    let who: string | undefined = "u1";
    const s = setup(
      [{ path: "server.js", content: "now" }],
      async () => who,
      undefined,
      () => void (who = "u2"), // B signs in after the save, while the code is read and kept
    );
    await s.attempts.add(
      lab.labKey,
      [{ path: "server.js", content: "old" }],
      report(1, 1),
      "v1",
      { attemptId: "a-1", suiteHash: "h", status: "confirmed" },
    );
    assert.equal(
      await s.docs.restore(lab, 1, { who: "u1", attemptId: "a-1" }),
      false,
    );
    assert.deepEqual(s.written, []);
  });

  it("an attempt document returns the exact text of that attempt's file", async () => {
    const s = setup([]);
    const text = "a\r\n  b\n\u00e9";
    await s.attempts.add(
      lab.labKey,
      [{ path: "lib/x.js", content: text }],
      report(1, 1),
      "v1",
    );
    const path = s.docs.pathOf(lab.labKey, 1, "lib/x.js");
    assert.match(path, /^\/[0-9a-f]+\/1\/lib\/x\.js$/);
    assert.equal(await s.docs.text(path), text);
    assert.equal(await s.docs.text("/nope/1/x.js"), "");
  });

  it("compare diffs the entry file and writes that attempt's checklist", async () => {
    const s = setup([]);
    await s.attempts.add(
      lab.labKey,
      [
        { path: "server.js", content: "1" },
        { path: "util.js", content: "2" },
      ],
      report(5, 8),
      "v1",
      { attemptId: "a1", suiteHash: "h", status: "confirmed" },
    );
    await s.docs.compare(lab, 1);
    assert.equal(s.diffs[0]![2], "server.js (attempt 1 ↔ now)");
    assert.equal(s.diffs[0]![0].scheme, "procodrr-attempt");
    assert.match(s.diffs[0]![0].path, /\/1\/server\.js$/);
    assert.equal(s.diffs[0]![1], join("/lab", "server.js"));
    assert.deepEqual(s.picks(), ["util.js"]);
    assert.equal(s.diffs[1]![2], "util.js (attempt 1 ↔ now)");
    assert.ok(
      s.lines.some((l) => l.includes("5 of 8 checks passed (attempt 1)")),
    );
    // A fail the server agreed with is a fail, not "confirmed".
    assert.ok(!s.lines.some((l) => l.includes("Confirmed by")));
  });

  it("looking at an old attempt does not show the terminal", async () => {
    const s = setup([]);
    await s.attempts.add(
      lab.labKey,
      [{ path: "server.js", content: "1" }],
      report(5, 8),
      "v1",
    );
    await s.docs.compare(lab, 1);
    assert.ok(!s.log.includes("show"));
    assert.ok(s.lines.length > 0); // still written, for whoever opens the terminal
  });

  it("compare says confirmed for a confirmed pass", async () => {
    const s = setup([]);
    await s.attempts.add(
      lab.labKey,
      [{ path: "server.js", content: "1" }],
      report(8, 8),
      "v1",
      { attemptId: "a1", suiteHash: "h", status: "confirmed" },
    );
    // The server ran the checks itself: that is what "Confirmed" means.
    await s.attempts.setStatus(lab.labKey, "a1", "confirmed", {
      passed: 8,
      total: 8,
      results: [],
      nodeVersion: null,
      rerun: true,
    });
    await s.docs.compare(lab, 1);
    assert.ok(s.lines.some((l) => l.includes("Confirmed by ProCodrr")));
  });

  it("restore writes nothing into a folder that holds another account's work", async () => {
    const folder = await mkdtemp(join(dir, "lab-"));
    await writeLabState(folder, {
      site: "site",
      courseId: crypto.randomUUID(),
      lessonId: null,
      assignmentId: crypto.randomUUID(),
      versionId: "v1",
      kind: "node",
      entry: "server.js",
      syncedAt: null,
      files: {},
      readOnly: {},
      account: "A",
    });
    let who = "B";
    const s = setup([{ path: "server.js", content: "now" }], async () => who);
    const add = () =>
      s.attempts.add(
        lab.labKey,
        [{ path: "server.js", content: "old" }],
        report(1, 1),
        "v1",
      );
    await add();
    assert.equal(await s.docs.restore({ ...lab, folder }, 1), false);
    assert.deepEqual(s.written, []);
    assert.ok(s.lines.some((l) => l.includes("another account")));
    who = "A";
    await add();
    assert.equal(await s.docs.restore({ ...lab, folder }, 1), true);
  });

  it("a restored attempt is never sent", async () => {
    const s = setup([{ path: "server.js", content: "now" }]);
    await s.attempts.add(
      lab.labKey,
      [{ path: "server.js", content: "old" }],
      report(5, 8),
      "v1",
      { attemptId: "a1", suiteHash: "h", status: "confirmed" },
    );
    await s.docs.restore(lab, 1);
    const [kept, original] = await s.attempts.list(lab.labKey);
    assert.equal(kept!.status, "local");
    assert.equal(kept!.attemptId, null);
    assert.equal(kept!.suiteHash, "h");
    assert.equal(original!.status, "confirmed");
  });

  it("restore does nothing when the current files cannot be read", async () => {
    const s = setup([]);
    await s.attempts.add(
      lab.labKey,
      [{ path: "server.js", content: "old" }],
      report(5, 8),
      "v1",
    );
    await s.docs.restore(lab, 1);
    assert.equal((await s.attempts.list(lab.labKey)).length, 1);
    assert.deepEqual(s.written, []);
    assert.ok(s.lines.some((l) => l.includes("nothing was restored")));
  });
});
