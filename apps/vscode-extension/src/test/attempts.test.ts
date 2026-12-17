import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

import type { CheckReport } from "@veolms/code-checker";

import { MAX_ATTEMPTS, answerToStatus, createAttempts } from "../attempts.ts";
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
});
