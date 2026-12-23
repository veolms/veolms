import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  appendFile,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { after, before, describe, it } from "node:test";

import type { CheckReport } from "@veolms/code-checker";

import {
  MAX_ATTEMPTS,
  answerToStatus,
  createAttempts,
  mayMove,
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

  it("an answer carries the learner's state along", () => {
    const state = { failedAttempts: 2 };
    const r = answerToStatus({
      passedCount: 0,
      totalCount: 1,
      state,
      check: { status: "checking" },
    } as never);
    assert.deepEqual(r, { status: "checking", state });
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
    const folder = join(dir, "attempts", sha256(key));
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, "log.json"), "{not json", "utf8");
    const next = await at.add(key, file("b"), report(false), "v1");
    assert.equal(next.n, 1);
    assert.equal(
      await readFile(join(folder, "log.broken.json"), "utf8"),
      "{not json",
    );
  });

  const meta = (
    attemptId: string,
    status: "waiting" | "checking" = "waiting",
  ) => ({
    attemptId,
    suiteHash: "h",
    status,
  });
  const folderOf = (key: string) => join(dir, "attempts", sha256(key));
  const eventsOf = (key: string, who?: string) =>
    join(
      join(dir, "attempts", sha256(who ? `${who}\n${key}` : key)),
      "log.jsonl",
    );

  it("two windows adding and changing status at the same time lose nothing, round after round", async () => {
    for (let round = 0; round < 6; round++) {
      const key = `s|${crypto.randomUUID()}`;
      const windows = [createAttempts(dir), createAttempts(dir)]; // two windows, one disk
      await windows[0]!.add(
        key,
        file("first"),
        report(true),
        "v1",
        meta("first"),
      );
      await Promise.all([
        ...Array.from({ length: 20 }, (_, i) =>
          windows[i % 2]!.add(
            key,
            file(`t${i}`),
            report(false),
            "v1",
            meta(`a${i}`),
          ),
        ),
        windows[1]!.setStatus(key, "first", "checking"),
      ]);
      const list = await windows[0]!.list(key);
      assert.equal(list.length, 21);
      assert.deepEqual(
        list.map((a) => a.n).sort((a, b) => a - b),
        Array.from({ length: 21 }, (_, i) => i + 1),
      );
      assert.equal(
        list.find((a) => a.attemptId === "first")!.status,
        "checking",
      );
      // Both windows read the same history, in the same order, with the same numbers.
      assert.deepEqual(await windows[1]!.list(key), list);
    }
  });

  it("two real processes writing one lab's log at once lose nothing", async () => {
    const key = `s|${crypto.randomUUID()}`;
    const writer = join(import.meta.dirname, "attempts-writer.mts");
    const run = (tag: string) =>
      new Promise<void>((resolve, reject) => {
        const child = spawn(
          process.execPath,
          ["--import", "tsx", writer, dir, key, tag, "25"],
          { stdio: "inherit" },
        );
        child.on("exit", (code) =>
          code === 0 ? resolve() : reject(new Error(`writer ${tag}: ${code}`)),
        );
      });
    await Promise.all([run("p"), run("q")]);
    const list = await createAttempts(dir).list(key);
    assert.equal(list.length, 50);
    assert.deepEqual(
      list.map((a) => a.n).sort((a, b) => a - b),
      Array.from({ length: 50 }, (_, i) => i + 1),
    );
    assert.ok(list.every((a) => a.status === "checking")); // each writer moved its own on
  });

  it("a line torn by a crash loses only itself", async () => {
    const { at, key } = fresh();
    await at.add(key, file("a"), report(true), "v1", meta("one"));
    await appendFile(
      eventsOf(key),
      '{"k":"add","id":"x","attempt":{"status":"wai',
    ); // no newline: a crash mid-write
    await at.add(key, file("b"), report(true), "v1", meta("two"));
    await appendFile(eventsOf(key), "\n\nnot json at all\n");
    const list = await at.list(key);
    assert.deepEqual(
      list.map((a) => [a.n, a.attemptId]),
      [
        [2, "two"],
        [1, "one"],
      ],
    );
  });

  it("status lines that arrive in the wrong order never take a verdict back", async () => {
    const { at, key } = fresh();
    const made = await at.add(key, file("a"), report(true), "v1", meta("one"));
    assert.equal(made.status, "waiting");
    const line = (status: string) =>
      "\n" + JSON.stringify({ k: "status", attemptId: "one", status }) + "\n";
    // Another window's `confirmed` was written first, then this one's late `checking`.
    await appendFile(
      eventsOf(key),
      line("confirmed") + line("checking") + line("waiting"),
    );
    assert.equal((await at.list(key))[0]!.status, "confirmed");
  });

  it("not-checked is below a verdict, but still reachable from waiting and checking", () => {
    assert.equal(mayMove("confirmed", "not-checked"), false);
    assert.equal(mayMove("different", "not-checked"), false);
    assert.equal(mayMove("waiting", "not-checked"), true);
    assert.equal(mayMove("checking", "not-checked"), true);
    assert.equal(mayMove("not-checked", "confirmed"), true); // a later fetch can still find the verdict
    assert.equal(mayMove("confirmed", "different"), true);
  });

  it("a refusal that arrives after the verdict does not replace it", async () => {
    const { at, key } = fresh();
    await at.add(key, file("a"), report(true), "v1", meta("one"));
    await at.setStatus(key, "one", "confirmed");
    const kept = await at.setStatus(key, "one", "not-checked");
    assert.equal(kept!.status, "confirmed");
    assert.equal((await at.list(key))[0]!.status, "confirmed");
  });

  it("the same attempt added twice (two windows recovering it) is one attempt", async () => {
    const { at, key } = fresh();
    const a = await at.add(key, file("a"), report(true), "v1", meta("one"));
    const b = await createAttempts(dir).add(
      key,
      file("a"),
      report(true),
      "v1",
      meta("one"),
    );
    assert.equal((await at.list(key)).length, 1);
    assert.equal(b.n, a.n);
  });

  it("add and setStatus return the attempt as the history now has it", async () => {
    const { at, key } = fresh();
    await at.add(key, file("a"), report(true), "v1", meta("one"));
    const other = createAttempts(dir);
    await other.setStatus(key, "one", "confirmed"); // another window's verdict
    const again = await at.add(key, file("b"), report(true), "v1", meta("two"));
    assert.equal(again.n, 2);
    const kept = await at.setStatus(key, "one", "checking"); // late: refused, shown as stored
    assert.equal(kept!.status, "confirmed");
  });

  describe("the index of unanswered attempts", () => {
    const markerOf = (id: string) => join(dir, "waiting", `${id}.json`);
    const exists = (f: string) =>
      readFile(f).then(
        () => true,
        () => false,
      );

    it("has one marker per attempt, found by a window that never saw it made", async () => {
      const key = `s|${crypto.randomUUID()}`;
      const a = createAttempts(dir, async () => "acct-A");
      await a.add(key, file("a"), report(true), "v1", meta("w-one"));
      await a.add(
        key,
        file("b"),
        report(true),
        "v1",
        meta("c-one", "checking"),
      );
      await a.add(key, file("c"), report(true), "v1", meta("w-two"));
      const mine = (await createAttempts(dir).waiting()).filter(
        (w) => w.labKey === key,
      );
      assert.deepEqual(mine.map((w) => [w.attemptId, w.account]).sort(), [
        ["c-one", "acct-A"],
        ["w-one", "acct-A"],
        ["w-two", "acct-A"],
      ]);
    });

    it("goes when the attempt reaches a verdict, not before", async () => {
      const key = `s|${crypto.randomUUID()}`;
      const at = createAttempts(dir, async () => "acct-A");
      for (const id of ["a1", "a2", "a3"])
        await at.add(key, file(id), report(true), "v1", meta(id));
      await at.setStatus(key, "a1", "checking");
      assert.ok(await exists(markerOf("a1"))); // still unanswered
      await at.setStatus(key, "a1", "confirmed");
      await at.setStatus(key, "a2", "not-checked");
      await at.setStatus(key, "a3", "different");
      for (const id of ["a1", "a2", "a3"])
        assert.equal(await exists(markerOf(id)), false);
      assert.deepEqual(
        (await at.waiting()).filter((w) => w.labKey === key),
        [],
      );
    });

    it("is written before the attempt's line, so a crash cannot leave an unindexed attempt", async () => {
      const key = `s|${crypto.randomUUID()}`;
      const at = createAttempts(dir, async () => "acct-A");
      await mkdir(eventsOf(key, "acct-A"), { recursive: true }); // the line cannot be appended
      await assert.rejects(
        at.add(key, file("a"), report(true), "v1", meta("crash-1")),
      );
      assert.ok(await exists(markerOf("crash-1")));
    });

    it("a marker whose attempt is not in the log is ignored, and removed only when old", async () => {
      const key = `s|${crypto.randomUUID()}`;
      const at = createAttempts(dir, async () => "acct-A");
      await at.add(key, file("a"), report(true), "v1", meta("real"));
      await mkdir(join(dir, "waiting"), { recursive: true });
      const stray = (id: string) =>
        writeFile(
          markerOf(id),
          JSON.stringify({ labKey: key, account: "acct-A" }),
        );
      await stray("young");
      await stray("old");
      const longAgo = new Date(Date.now() - 2 * 3_600_000);
      await utimes(markerOf("old"), longAgo, longAgo);
      const found = (await at.waiting()).filter((w) => w.labKey === key);
      assert.deepEqual(
        found.map((w) => w.attemptId),
        ["real"],
      );
      assert.ok(await exists(markerOf("young"))); // an add may be in progress
      assert.equal(await exists(markerOf("old")), false);
    });

    it("a leftover marker of an answered attempt is ignored and cleaned", async () => {
      const key = `s|${crypto.randomUUID()}`;
      const at = createAttempts(dir, async () => "acct-A");
      await at.add(key, file("a"), report(true), "v1", meta("done"));
      await at.setStatus(key, "done", "confirmed");
      await writeFile(
        markerOf("done"),
        JSON.stringify({ labKey: key, account: "acct-A" }),
      );
      assert.deepEqual(
        (await at.waiting()).filter((w) => w.labKey === key),
        [],
      );
      assert.equal(await exists(markerOf("done")), false);
    });

    it("keeps each account's attempts apart, and nobody-signed-in has none", async () => {
      const key = `s|${crypto.randomUUID()}`;
      await createAttempts(dir, async () => "acct-A").add(
        key,
        file("a"),
        report(true),
        "v1",
        meta("only-a"),
      );
      await createAttempts(dir, async () => "acct-B").add(
        key,
        file("b"),
        report(true),
        "v1",
        meta("only-b"),
      );
      await createAttempts(dir).add(
        key,
        file("c"),
        report(true),
        "v1",
        meta("nobody"),
      );
      const all = (await createAttempts(dir).waiting()).filter(
        (w) => w.labKey === key,
      );
      assert.deepEqual(all.map((w) => w.account).sort(), ["acct-A", "acct-B"]);
    });

    it("one lab whose log cannot be read does not hide the others", async () => {
      const bad = `s|${crypto.randomUUID()}`;
      const good = `s|${crypto.randomUUID()}`;
      const at = createAttempts(dir, async () => "acct-A");
      await at.add(bad, file("a"), report(true), "v1", meta("bad-1"));
      await at.add(good, file("b"), report(true), "v1", meta("good-1"));
      await rm(eventsOf(bad, "acct-A")); // unreadable: a folder where the file should be
      await mkdir(eventsOf(bad, "acct-A"));
      const found = (await at.waiting()).map((w) => w.attemptId);
      assert.ok(found.includes("good-1"));
      assert.ok(found.includes("bad-1")); // not provably answered, so still named
    });
  });

  it("an attempt dropped to stay under the cap is not added again by every refresh from the server", async () => {
    const { at, key } = fresh();
    for (let i = 0; i < MAX_ATTEMPTS + 1; i++)
      await at.add(key, file(`f${i}`), report(false), "v1", {
        attemptId: `id${i}`,
        suiteHash: "h",
        status: "confirmed",
      });
    assert.ok(!(await at.list(key)).some((a) => a.attemptId === "id0")); // pruned
    const row = {
      source: "editor",
      attemptId: "id0",
      createdAt: "2026-12-01T00:00:00.000Z",
      status: "checked",
      passed: false,
      passedCount: 0,
      totalCount: 1,
      results: [],
      files: [{ path: "index.js", content: "f0" }],
    } as never;
    const lines = async () =>
      (await readFile(eventsOf(key), "utf8")).split("\n").filter(Boolean)
        .length;
    const before = await lines();
    assert.equal(await at.mergeServer(key, [row]), false);
    assert.equal(await lines(), before);
  });

  it("two real processes writing records of over 512 KB each lose nothing", async () => {
    const key = `s|${crypto.randomUUID()}`;
    const writer = join(import.meta.dirname, "attempts-writer.mts");
    const run = (tag: string) =>
      new Promise<void>((resolve, reject) => {
        const child = spawn(
          process.execPath,
          ["--import", "tsx", writer, dir, key, tag, "10", "700"],
          { stdio: "inherit" },
        );
        child.on("exit", (code) =>
          code === 0 ? resolve() : reject(new Error(`writer ${tag}: ${code}`)),
        );
      });
    await Promise.all([run("p"), run("q")]);
    const list = await createAttempts(dir).list(key);
    assert.equal(list.length, 20);
    assert.ok(list.every((a) => a.status === "checking"));
    // Every line on disk is a whole event: none was cut by another window's write.
    const lines = (await readFile(eventsOf(key), "utf8"))
      .split("\n")
      .filter(Boolean);
    assert.equal(lines.length, 40);
    for (const line of lines) JSON.parse(line);
  });

  it("an attempt is saved even when the index of waiting attempts cannot be written", async () => {
    const root = await mkdtemp(join(tmpdir(), "procodrr-noindex-"));
    try {
      await writeFile(
        join(root, "waiting"),
        "a file where the folder should be",
      );
      const said: string[] = [];
      const at = createAttempts(
        root,
        async () => "acct-A",
        (line) => said.push(line),
      );
      const key = `s|${crypto.randomUUID()}`;
      const made = await at.add(
        key,
        file("a"),
        report(true),
        "v1",
        meta("kept"),
      );
      assert.equal(made.attemptId, "kept");
      assert.equal((await at.list(key)).length, 1);
      assert.equal(said.length, 1); // told once, not swallowed
      assert.match(said[0]!, /waiting/i);
      // and a later verdict is not blocked by the same trouble
      assert.equal(
        (await at.setStatus(key, "kept", "confirmed"))!.status,
        "confirmed",
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
