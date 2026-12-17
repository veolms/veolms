import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

import type { CheckReport } from "@veolms/code-checker";

import { MAX_ATTEMPTS, createAttempts } from "../attempts.ts";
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
    assert.equal(first.sent, "not-sent");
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

  it("markSent records the server's verdict", async () => {
    const { at, key } = fresh();
    await at.add(key, file("a"), report(true), "v1");
    await at.markSent(key, 1, true);
    const [a] = await at.list(key);
    assert.equal(a!.sent, "sent");
    assert.equal(a!.passedOnServer, true);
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
