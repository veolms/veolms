import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

import type { CheckReport } from "@veolms/code-checker";

import {
  MAX_ATTEMPTS,
  answerToStatus,
  createAttempts,
  serverResults,
} from "../attempts.ts";
import { sha256 } from "../local-fs.ts";

const report = (passed: boolean, count = 1): CheckReport => ({
  durationMs: 1,
  results: Array.from({ length: count }, (_, i) => ({
    id: `t${i}`,
    name: `t${i}`,
    hidden: false,
    passed,
    ms: 1,
  })),
});
const file = (content: string) => [{ path: "index.js", content }];

describe("attempts", () => {
  let dir: string;
  before(
    async () => void (dir = await mkdtemp(join(tmpdir(), "procodrr-att-"))),
  );
  after(async () => rm(dir, { recursive: true, force: true }));
  const fresh = () => ({
    at: createAttempts(dir),
    key: `s|${crypto.randomUUID()}`,
  });

  it("are numbered 1, 2, 3 and listed newest first", async () => {
    const { at, key } = fresh();
    for (const text of ["a", "b", "c"])
      await at.add(key, file(text), report(false), "v1");
    assert.deepEqual(
      (await at.list(key)).map((a) => a.n),
      [3, 2, 1],
    );
    const first = (await at.list(key)).at(-1)!;
    assert.equal(first.status, "local"); // no meta: never sent
    assert.equal(first.attemptId, null);
  });

  it("two attempts with the same file share one blob", async () => {
    const { at, key } = fresh();
    await at.add(key, file("same-text"), report(false), "v1");
    await at.add(key, file("same-text"), report(true), "v1");
    const blobs = await readdir(join(dir, "blobs"));
    assert.equal(blobs.filter((b) => b === sha256("same-text")).length, 1);
  });

  it("files(n) returns the exact text of attempt n", async () => {
    const { at, key } = fresh();
    await at.add(key, file("one\r\n"), report(false), "v1");
    await at.add(key, file("two"), report(false), "v1");
    assert.deepEqual(await at.files(key, 1), file("one\r\n"));
    assert.deepEqual(await at.files(key, 2), file("two"));
  });

  it("setStatus records the server's verdict", async () => {
    const { at, key } = fresh();
    await at.add(key, file("a"), report(true), "v1", {
      attemptId: "a1",
      suiteHash: "h",
      status: "checking",
    });
    const server = { passed: 1, total: 1, results: [], nodeVersion: "v22.1.0" };
    await at.setStatus(key, "a1", "confirmed", server);
    const [a] = await at.list(key);
    assert.equal(a!.status, "confirmed");
    assert.deepEqual(a!.server, server);
    assert.equal(a!.suiteHash, "h");
  });

  it("a late waiting or checking write never takes back a verdict", async () => {
    const { at, key } = fresh();
    await at.add(key, file("a"), report(true), "v1", {
      attemptId: "a1",
      suiteHash: "h",
      status: "waiting",
    });
    const server = { passed: 0, total: 1, results: [], nodeVersion: null };
    assert.equal(
      (await at.setStatus(key, "a1", "different", server))!.status,
      "different",
    );
    for (const late of ["checking", "waiting"] as const) {
      const kept = await at.setStatus(key, "a1", late);
      assert.equal(kept!.status, "different");
      assert.deepEqual(kept!.server, server);
    }
    assert.equal((await at.list(key))[0]!.status, "different");
    // Forward moves still work: waiting, checking, then the verdict.
    await at.add(key, file("b"), report(true), "v1", {
      attemptId: "a2",
      suiteHash: "h",
      status: "waiting",
    });
    assert.equal(
      (await at.setStatus(key, "a2", "checking"))!.status,
      "checking",
    );
    assert.equal(
      (await at.setStatus(key, "a2", "waiting"))!.status,
      "checking",
    );
    assert.equal(await at.setStatus(key, "nope", "checking"), undefined);
  });

  it("add and setStatus at the same time keep both changes", async () => {
    const { at, key } = fresh();
    const meta = (id: string) => ({
      attemptId: id,
      suiteHash: "h",
      status: "checking" as const,
    });
    await at.add(key, file("a"), report(true), "v1", meta("a1"));
    await Promise.all([
      at.add(key, file("b"), report(true), "v1", meta("a2")),
      at.setStatus(key, "a1", "confirmed"),
      at.add(key, file("c"), report(true), "v1", meta("a3")),
      at.setStatus(key, "a2", "different"),
    ]);
    const list = (await at.list(key)).reverse();
    assert.deepEqual(
      list.map((a) => [a.n, a.attemptId, a.status]),
      [
        [1, "a1", "confirmed"],
        [2, "a2", "different"],
        [3, "a3", "checking"],
      ],
    );
  });

  it("old records read as the new statuses", async () => {
    const { at, key } = fresh();
    const old = (n: number, passed: number, extra: object) => ({
      n,
      at: "2026-12-01T10:00:00.000Z",
      versionId: "v1",
      files: {},
      passed,
      total: 2,
      results: [],
      ...extra,
    });
    const dirOf = join(dir, "attempts", sha256(key));
    await mkdir(dirOf, { recursive: true });
    await writeFile(
      join(dirOf, "log.json"),
      JSON.stringify([
        old(1, 2, { sent: "sent", passedOnServer: true }),
        old(2, 2, { sent: "sent", passedOnServer: false }), // we passed, the server did not
        old(3, 1, { sent: "sent", passedOnServer: false }), // both failed
        old(4, 2, { sent: "not-sent" }),
      ]),
    );
    const list = (await at.list(key)).reverse();
    assert.deepEqual(
      list.map((a) => a.status),
      ["confirmed", "different", "confirmed", "not-checked"],
    );
    assert.ok(list.every((a) => a.attemptId === null && !("sent" in a)));
  });

  it("an answer maps to a status and the server's result", () => {
    const answer = (check: object) =>
      ({
        passedCount: 2,
        totalCount: 3,
        check: { results: [], serverNodeVersion: "v22.1.0", ...check },
      }) as never;
    assert.deepEqual(answerToStatus(answer({ status: "checking" })), {
      status: "checking",
    });
    assert.deepEqual(answerToStatus(answer({ status: "error" })), {
      status: "not-checked",
    });
    const agreed = answerToStatus(answer({ status: "checked", agreed: true }));
    assert.equal(agreed.status, "confirmed");
    assert.deepEqual(agreed.server, {
      passed: 2,
      total: 3,
      results: [],
      nodeVersion: "v22.1.0",
    });
    assert.equal(
      answerToStatus(answer({ status: "checked", agreed: false })).status,
      "different",
    );
  });

  it("each signed-in account has its own attempts for a lab", async () => {
    let who: string | undefined = "u1";
    const at = createAttempts(dir, async () => who);
    const key = `s|${crypto.randomUUID()}`;
    await at.add(key, file("mine"), report(false), "v1", {
      attemptId: "id1",
      suiteHash: "h",
      status: "waiting",
    });
    who = "u2";
    assert.deepEqual(await at.list(key), []);
    await at.add(key, file("theirs"), report(true), "v1");
    assert.equal((await at.list(key)).length, 1);
    assert.deepEqual(await at.files(key, 1), [
      { path: "index.js", content: "theirs" },
    ]);
    // u2 cannot reach u1's attempt, even by its id.
    await at.setStatus(key, "id1", "confirmed");
    who = "u1";
    const back = await at.list(key);
    assert.equal(back.length, 1);
    assert.equal(back[0]!.passed, 0); // u1's failed attempt, not u2's pass
    assert.equal(back[0]!.status, "waiting");
  });

  it("a call that names its account writes there, even when another signs in meanwhile", async () => {
    let who: string | undefined = "u1";
    const at = createAttempts(dir, async () => who);
    const key = `s|${crypto.randomUUID()}`;
    const named = await at.who(key); // taken once, before any awaited work
    assert.equal(named, "u1");
    who = "u2"; // another learner signs in while the work is under way
    await at.add(
      key,
      file("mine"),
      report(false),
      "v1",
      { attemptId: "id1", suiteHash: "h", status: "waiting" },
      named,
    );
    await at.setStatus(key, "id1", "checking", undefined, named);
    const rows = [
      {
        id: crypto.randomUUID(),
        passed: true,
        passedCount: 1,
        totalCount: 1,
        failedTestIds: [],
        versionNumber: 1,
        createdAt: "2026-12-17T10:00:00.000Z",
        files: [{ path: "index.js", content: "from the server" }],
        results: [],
        durationMs: null,
        solveSeconds: null,
        status: "checked",
        attemptId: crypto.randomUUID(),
        source: "editor",
      },
    ] as never;
    assert.equal(await at.mergeServer(key, rows, undefined, named), true);
    assert.deepEqual(await at.list(key), []); // u2 sees nothing of u1's
    const mine = await at.list(key, named);
    assert.deepEqual(
      mine.map((a) => [a.n, a.status]),
      [
        [2, "confirmed"],
        [1, "checking"],
      ],
    );
    assert.deepEqual(await at.files(key, 1, named), [
      { path: "index.js", content: "mine" },
    ]);
    assert.deepEqual(await at.files(key, 1), []);
    // null names the shared log of a signed-out computer.
    await at.add(key, file("anon"), report(true), "v1", undefined, null);
    assert.equal((await at.list(key, null)).length, 1);
    assert.deepEqual(await at.list(key), []);
  });

  it("two adds of the same file at once do not collide on its blob", async () => {
    const { at, key } = fresh();
    await Promise.all(
      [1, 2, 3, 4].map(() =>
        at.add(`${key}${Math.random()}`, file("same-blob"), report(true), "v"),
      ),
    );
    assert.equal(
      (await readdir(join(dir, "blobs"))).filter((b) => b.endsWith(".tmp"))
        .length,
      0,
    );
  });

  it("server results take name and hidden from the lab's suite", () => {
    const tests = {
      format: "cases",
      cases: [
        { id: "a", name: "adds", hidden: false },
        { id: "h", name: "big input", hidden: true },
      ],
    } as never;
    const out = serverResults(
      [
        { id: "a", passed: false, message: "nope" },
        { id: "h", passed: false, message: "secret" },
        { id: "zz", passed: false, message: "who knows" },
      ],
      tests,
    );
    assert.deepEqual(
      out.map((r) => [r.id, r.name, r.hidden]),
      [
        ["a", "adds", false],
        ["h", "big input", true],
        ["zz", "zz", true], // unknown: the id is the label and it is hidden
      ],
    );
    // With no suite at all, nothing is visible and nothing reads "undefined".
    assert.ok(
      serverResults([{ id: "a", passed: false }]).every((r) => r.hidden),
    );
    const script = {
      format: "script",
      source: "",
      tests: [{ id: "s", name: "script test", hidden: false }],
    } as never;
    assert.equal(
      serverResults([{ id: "s", passed: true }], script)[0]!.name,
      "script test",
    );
  });

  it("a test the suite does not know keeps no message, whatever the lab shows", () => {
    const tests = {
      format: "cases",
      cases: [{ id: "a", name: "adds", hidden: false }],
    } as never;
    const out = serverResults(
      [
        { id: "a", passed: false, message: "nope" },
        { id: "zz", passed: false, message: "secret detail" },
      ],
      tests,
    );
    assert.equal(out[0]!.message, "nope");
    assert.equal("message" in out[1]!, false);
    assert.equal(
      "message" in
        serverResults([{ id: "a", passed: false, message: "m" }])[0]!,
      false,
    );
  });

  it("an answer or a history row keeps whether the server ran the checks (missing: it did not run)", async () => {
    const body = (extra: object) =>
      ({
        passedCount: 1,
        totalCount: 1,
        check: {
          status: "checked",
          agreed: true,
          serverNodeVersion: null,
          results: [{ id: "a", passed: true }],
        },
        ...extra,
      }) as never;
    assert.equal(answerToStatus(body({ rerun: true })).server!.rerun, true);
    assert.equal(
      answerToStatus(body({ rerun: false })).server!.rerun,
      undefined,
    );
    assert.equal(answerToStatus(body({})).server!.rerun, undefined);
    const { at, key } = fresh();
    const mk = (extra: object) =>
      ({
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
        ...extra,
      }) as never;
    await at.mergeServer(key, [mk({ rerun: true })]);
    assert.equal((await at.list(key))[0]!.server!.rerun, true);
    const other = fresh();
    await other.at.mergeServer(other.key, [mk({})]);
    assert.equal((await other.at.list(other.key))[0]!.server!.rerun, undefined);
  });

  it("an answer's results carry the suite's names", () => {
    const tests = {
      format: "cases",
      cases: [{ id: "a", name: "adds", hidden: false }],
    } as never;
    const res = answerToStatus(
      {
        passedCount: 0,
        totalCount: 1,
        check: {
          status: "checked",
          agreed: false,
          serverNodeVersion: null,
          results: [{ id: "a", passed: false }],
        },
      } as never,
      tests,
    );
    assert.equal(res.server!.results[0]!.name, "adds");
  });

  it("past 500 the oldest failed attempt is dropped, passed ones are kept", async () => {
    const { at, key } = fresh();
    await at.add(key, file("p"), report(true), "v1"); // n=1 passed
    for (let i = 0; i < MAX_ATTEMPTS; i++)
      await at.add(key, file(`f${i}`), report(false), "v1");
    const list = await at.list(key);
    assert.equal(list.length, MAX_ATTEMPTS);
    assert.ok(
      list.some((a) => a.n === 1),
      "the passed one stays",
    );
    assert.ok(!list.some((a) => a.n === 2), "oldest failed one is gone");
    assert.equal(list[0]!.n, MAX_ATTEMPTS + 1);
  });

  it("past 500 a waiting or checking attempt is never the one dropped", async () => {
    const { at, key } = fresh();
    for (let i = 0; i < MAX_ATTEMPTS; i++)
      await at.add(key, file(`p${i}`), report(true), "v1"); // 500 passed ones stay
    for (const [id, status] of [
      ["w1", "waiting"],
      ["c1", "checking"],
    ] as const)
      await at.add(key, file(id), report(false), "v1", {
        attemptId: id,
        suiteHash: "h",
        status,
      });
    const list = await at.list(key);
    // Nothing else could go, so the log is over the cap rather than losing an unanswered attempt.
    assert.deepEqual(
      list.slice(0, 2).map((a) => a.attemptId),
      ["c1", "w1"],
    );
    assert.equal(list.length, MAX_ATTEMPTS + 2);
    // Once answered as a fail, it can be dropped like any other failed attempt.
    await at.setStatus(key, "w1", "different");
    await at.add(key, file("again"), report(false), "v1");
    assert.ok(!(await at.list(key)).some((a) => a.attemptId === "w1"));
  });

  it("a damaged log.json starts a new log and keeps the old file as log.broken.json", async () => {
    const { at, key } = fresh();
    await at.add(key, file("a"), report(false), "v1");
    const folder = join(dir, "attempts", sha256(key));
    await writeFile(join(folder, "log.json"), "{not json", "utf8");
    const next = await at.add(key, file("b"), report(false), "v1");
    assert.equal(next.n, 1);
    assert.equal(
      await readFile(join(folder, "log.broken.json"), "utf8"),
      "{not json",
    );
  });

  it("two windows writing one lab's log at once drop none of each other's attempts", async () => {
    const key = `s|${crypto.randomUUID()}`;
    const windows = [createAttempts(dir), createAttempts(dir)]; // two windows, one disk
    await Promise.all(
      Array.from({ length: 24 }, (_, i) =>
        windows[i % 2]!.add(key, file(`t${i}`), report(false), "v1", {
          attemptId: `a${i}`,
          suiteHash: "h",
          status: "waiting",
        }),
      ),
    );
    const list = await windows[0]!.list(key);
    assert.equal(list.length, 24);
    assert.deepEqual(
      list.map((a) => a.n).sort((a, b) => a - b),
      Array.from({ length: 24 }, (_, i) => i + 1),
    );
  });

  it("a status change in one window is not undone by an add in another", async () => {
    const key = `s|${crypto.randomUUID()}`;
    const [one, two] = [createAttempts(dir), createAttempts(dir)];
    const meta = (attemptId: string) => ({
      attemptId,
      suiteHash: "h",
      status: "waiting" as const,
    });
    await one.add(key, file("0"), report(true), "v1", meta("first"));
    await Promise.all([
      ...Array.from({ length: 10 }, (_, i) =>
        two.add(key, file(`x${i}`), report(false), "v1", meta(`more${i}`)),
      ),
      one.setStatus(key, "first", "checking"),
    ]);
    const list = await one.list(key);
    assert.equal(list.length, 11);
    assert.equal(list.find((a) => a.attemptId === "first")!.status, "checking");
  });

  it("a lock left by a window that crashed does not block the log for ever", async () => {
    const { at, key } = fresh();
    await at.add(key, file("a"), report(false), "v1");
    const lock = join(dir, "attempts", sha256(key), "log.lock");
    await mkdir(lock);
    const old = new Date(Date.now() - 10 * 60_000);
    await utimes(lock, old, old);
    const next = await at.add(key, file("b"), report(false), "v1");
    assert.equal(next.n, 2);
  });

  describe("the index of waiting attempts", () => {
    const meta = (attemptId: string, status: "waiting" | "checking") => ({
      attemptId,
      suiteHash: "h",
      status,
    });

    it("lists a waiting attempt without being told which lab, in a window that never saw it made", async () => {
      const key = `s|${crypto.randomUUID()}`;
      await createAttempts(dir, async () => "acct-A").add(
        key,
        file("a"),
        report(true),
        "v1",
        meta("w-one", "waiting"),
      );
      await createAttempts(dir, async () => "acct-A").add(
        key,
        file("b"),
        report(true),
        "v1",
        meta("c-one", "checking"),
      );
      const reloaded = createAttempts(dir, async () => "acct-A");
      const mine = (await reloaded.waiting()).filter((w) => w.labKey === key);
      assert.deepEqual(mine, [{ labKey: key, account: "acct-A" }]);
    });

    it("is left when the attempt is sent, answered or refused", async () => {
      const key = `s|${crypto.randomUUID()}`;
      const at = createAttempts(dir, async () => "acct-A");
      for (const id of ["a", "b", "c"])
        await at.add(key, file(id), report(true), "v1", meta(id, "waiting"));
      const count = async () =>
        (await at.waiting()).filter((w) => w.labKey === key).length;
      assert.equal(await count(), 1); // one entry per lab and account
      await at.setStatus(key, "a", "checking");
      await at.setStatus(key, "b", "not-checked");
      assert.equal(await count(), 1);
      await at.setStatus(key, "c", "confirmed");
      assert.equal(await count(), 0);
    });

    it("keeps each account's waiting attempts apart", async () => {
      const key = `s|${crypto.randomUUID()}`;
      await createAttempts(dir, async () => "acct-A").add(
        key,
        file("a"),
        report(true),
        "v1",
        meta("only-a", "waiting"),
      );
      await createAttempts(dir, async () => "acct-B").add(
        key,
        file("b"),
        report(true),
        "v1",
        meta("only-b", "waiting"),
      );
      const all = (await createAttempts(dir).waiting()).filter(
        (w) => w.labKey === key,
      );
      assert.deepEqual(all.map((w) => w.account).sort(), ["acct-A", "acct-B"]);
    });
  });
});
