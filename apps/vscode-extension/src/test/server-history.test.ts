import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

import type { CodingSubmissionSummary } from "@veolms/contracts";

import { createAttempts } from "../attempts.ts";
import { refreshServerHistory } from "../server-history.ts";

const row = (
  over: Partial<CodingSubmissionSummary> = {},
): CodingSubmissionSummary => ({
  id: crypto.randomUUID(),
  passed: true,
  passedCount: 1,
  totalCount: 1,
  failedTestIds: [],
  versionNumber: 1,
  createdAt: "2026-12-17T10:00:00.000Z",
  files: [{ path: "index.js", content: "x" }],
  results: [],
  durationMs: null,
  solveSeconds: null,
  status: "checked",
  attemptId: crypto.randomUUID(),
  source: "editor",
  rerun: false,
  ...over,
});

describe("server history", () => {
  let dir: string;
  before(
    async () => void (dir = await mkdtemp(join(tmpdir(), "procodrr-sh-"))),
  );
  after(async () => rm(dir, { recursive: true, force: true }));
  const fresh = () => ({
    // Signed in, as the history is only ever pulled for an account.
    at: createAttempts(dir, async () => "u1"),
    key: `s|${crypto.randomUUID()}`,
  });
  const report = { durationMs: 1, results: [] };
  const passReport = {
    durationMs: 1,
    results: [{ id: "t1", name: "t1", hidden: false, passed: true, ms: 1 }],
  };

  it("attempts from another computer are added after the local ones", async () => {
    const { at, key } = fresh();
    await at.add(key, [{ path: "a.js", content: "a" }], report, "v1");
    const late = row({ createdAt: "2026-12-17T12:00:00.000Z" });
    const early = row();
    const web = row({ source: "website" });
    assert.equal(await at.mergeServer(key, [late, early, web]), true);
    const list = await at.list(key);
    assert.deepEqual(
      list.map((a) => [a.n, a.attemptId, a.status]),
      [
        [3, late.attemptId, "confirmed"],
        [2, early.attemptId, "confirmed"],
        [1, null, "local"],
      ],
    );
    assert.equal(await at.mergeServer(key, [late, early]), false);
    assert.equal((await at.files(key, 2))[0]!.content, "x");
  });

  it("a known attempt only updates its status", async () => {
    const { at, key } = fresh();
    const mine = await at.add(
      key,
      [{ path: "a.js", content: "a" }],
      report,
      "v1",
      {
        attemptId: crypto.randomUUID(),
        suiteHash: "h",
        status: "checking",
      },
    );
    const final = await at.add(
      key,
      [{ path: "a.js", content: "b" }],
      report,
      "v1",
      {
        attemptId: crypto.randomUUID(),
        suiteHash: "h",
        status: "different",
      },
    );
    await at.mergeServer(key, [
      row({ attemptId: mine.attemptId, status: "error" }),
      row({ attemptId: final.attemptId, status: "checked" }),
    ]);
    const list = await at.list(key);
    assert.equal(list.length, 2);
    assert.deepEqual(
      list.map((a) => a.status),
      ["different", "not-checked"],
    );
  });

  it("a waiting attempt the server agrees with becomes confirmed", async () => {
    const { at, key } = fresh();
    const mine = await at.add(
      key,
      [{ path: "a.js", content: "a" }],
      passReport,
      "v1",
      { attemptId: crypto.randomUUID(), suiteHash: "h", status: "waiting" },
    );
    await at.mergeServer(key, [
      row({ attemptId: mine.attemptId, status: "checked", passed: true }),
    ]);
    const [a] = await at.list(key);
    assert.equal(a!.status, "confirmed");
    assert.equal(a!.server?.total, 1);
  });

  it("a checking pass the server rejects becomes different, with the server's results", async () => {
    const { at, key } = fresh();
    const mine = await at.add(
      key,
      [{ path: "a.js", content: "a" }],
      passReport,
      "v1",
      { attemptId: crypto.randomUUID(), suiteHash: "h", status: "checking" },
    );
    assert.equal(
      await at.mergeServer(key, [
        row({
          attemptId: mine.attemptId,
          status: "checked",
          passed: false,
          passedCount: 0,
          totalCount: 1,
        }),
      ]),
      true,
    );
    const [a] = await at.list(key);
    assert.equal(a!.status, "different");
    assert.equal(a!.server?.passed, 0);
    // The status is final: asking again changes nothing.
    assert.equal(
      await at.mergeServer(key, [
        row({ attemptId: mine.attemptId, status: "checked", passed: true }),
      ]),
      false,
    );
  });

  it("a row without files is skipped", async () => {
    const { at, key } = fresh();
    assert.equal(await at.mergeServer(key, [row({ files: null })]), false);
    assert.equal((await at.list(key)).length, 0);
  });

  it("asks for editor attempts only, so the history limit counts them alone", async () => {
    const { at, key } = fresh();
    const asked: string[] = [];
    await refreshServerHistory({
      api: {
        get: async (_s: string, path: string) => {
          asked.push(path);
          return { submissions: [] };
        },
      } as never,
      attempts: at,
      site: "s",
      assignmentId: "a1",
      log: () => {},
      changed: () => {},
    });
    void key;
    assert.deepEqual(asked, [
      "/coding-assignments/a1/submissions?source=editor",
    ]);
  });

  it("test names for imported results come from the suite when given", async () => {
    const { at, key } = fresh();
    await at.mergeServer(
      key,
      [row({ results: [{ id: "t1", passed: false, message: "m" }] })],
      {
        format: "cases",
        cases: [{ id: "t1", name: "adds", hidden: false }],
      } as never,
    );
    const [a] = await at.list(key);
    assert.equal(a!.results[0]!.name, "adds");
    assert.equal(a!.results[0]!.hidden, false);
  });

  it("a history pulled for account A is never written into account B's log", async () => {
    let who: string | undefined = "u1";
    const at = createAttempts(dir, async () => who);
    const key = `s|${crypto.randomUUID()}`;
    let release!: (rows: unknown) => void;
    const asked: Array<string | undefined> = [];
    const pending = refreshServerHistory({
      api: {
        get: (_s: string, _p: string, _schema: unknown, account?: string) => {
          asked.push(account);
          return new Promise((r) => (release = r));
        },
      } as never,
      attempts: at,
      site: "s",
      assignmentId: key.slice(2),
      log: () => {},
      changed: () => {},
    });
    await new Promise((r) => setTimeout(r, 20));
    who = "u2"; // B signs in while A's history is on its way
    release({ submissions: [row()] });
    await pending;
    assert.deepEqual(asked, ["u1"]); // the call itself is bound to A's token
    assert.deepEqual(await at.list(key), []); // B's log stays empty
    assert.equal((await at.list(key, "u1")).length, 1);
  });

  it("nobody signed in: no history is pulled and nothing lands in the shared log", async () => {
    const at = createAttempts(dir, async () => undefined);
    const key = `s|${crypto.randomUUID()}`;
    let asked = 0;
    let changed = 0;
    await refreshServerHistory({
      api: {
        get: async () => {
          asked++;
          return { submissions: [row()] };
        },
      } as never,
      attempts: at,
      site: "s",
      assignmentId: key.slice(2),
      log: () => {},
      changed: () => changed++,
    });
    assert.equal(asked, 0);
    assert.equal(changed, 0);
    assert.deepEqual(await at.list(key), []);
  });

  it("offline opening does not wait for history", async () => {
    const { at, key } = fresh();
    const logs: string[] = [];
    let changed = 0;
    const pending = refreshServerHistory({
      api: { get: () => Promise.reject(new Error("offline")) } as never,
      attempts: at,
      site: "s",
      assignmentId: key,
      log: (l) => logs.push(l),
      changed: () => changed++,
    });
    assert.ok(pending instanceof Promise);
    await pending;
    assert.equal(changed, 0);
    assert.equal(logs.length, 1);
  });
});
