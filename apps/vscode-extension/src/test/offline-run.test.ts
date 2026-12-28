import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import type { CheckReport } from "@veolms/code-checker";
import { generateSealingKeyPair } from "@veolms/code-checker/seal";

import { ApiError } from "../api.ts";
import { createAttempts } from "../attempts.ts";
import { createLabReader } from "../lab-read.ts";
import { createLabSync } from "../lab-sync.ts";
import { writeLabState, type LabState } from "../lab-state.ts";
import {
  createSuiteStore,
  loadSealingKey,
  type LabSuite,
} from "../lab-suite.ts";
import { sha256 } from "../local-fs.ts";
import { createOutbox } from "../outbox.ts";
import { createRunCheck } from "../run-check.ts";

const SITE = "https://x.test";
const ID = "11111111-1111-4111-8111-111111111111";
const VERSION = "22222222-2222-4222-8222-222222222222";
const KEY = { kid: "k1", publicKey: generateSealingKeyPair().publicKey };

let root: string;
let folder: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "veolms-offline-run-"));
  folder = join(root, "lab");
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "main.js"), "code", "utf8");
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const lab = (): LabState => ({
  site: SITE,
  courseId: "33333333-3333-4333-8333-333333333333",
  lessonId: "l1",
  assignmentId: ID,
  versionId: VERSION,
  kind: "function",
  entry: "main.js",
  syncedAt: null,
  files: { "main.js": sha256("code") },
  readOnly: {},
});

const suite: LabSuite = {
  assignmentId: ID,
  versionId: VERSION,
  suiteHash: "sh",
  title: "T",
  statement: "",
  kind: "function",
  entry: { file: "main.js" },
  tests: { format: "cases", cases: [] } as never,
  supportFiles: [],
  readOnlyFiles: [],
  hints: [],
  settings: { showHiddenInputs: false } as never,
};

/** Everything of Run & check as extension.ts and labs-commands.ts wire it, with the site unreachable. */
async function wire(down: ApiError, as: string | null = "u1") {
  const signedInAs = as ?? undefined; // null: nobody signed in
  const state = lab();
  await writeLabState(folder, state);
  const unreachable = async () => {
    throw down;
  };
  const api = {
    get: unreachable,
    put: unreachable,
    post: unreachable,
    account: async () => signedInAs,
  } as never;
  // What the lab's last open left on disk.
  const suites = createSuiteStore(join(root, "store"));
  await suites.write(`${SITE}|${ID}`, suite);
  await suites.writeKey(SITE, KEY);

  const sync = createLabSync({
    api,
    now: Date.now,
    timers: { setTimeout: () => 0, clearTimeout: () => {} },
    ask: async () => undefined,
    compare: async () => {},
    showError: () => {},
  });
  const reader = createLabReader({
    folderOf: async () => folder,
    check: (f, opts) => sync.check(f, opts),
    saveDirty: async () => {},
    flush: (f) => sync.flush(f),
  });
  // As extension.ts wires it: each account has its own log.
  const attempts = createAttempts(join(root, "store"), async () => signedInAs);
  const outbox = createOutbox({
    root: join(root, "store"),
    api,
    now: Date.now,
    onAnswer: async () => {},
    onRefused: async () => {},
  });
  const written: string[] = [];
  const runCheckNow = createRunCheck({
    api,
    attempts,
    outbox,
    sealingKey: (site) => loadSealingKey({ api, store: suites }, site),
    suites,
    terminal: {
      show: () => {},
      clear: () => {},
      write: (lines: string[]) => written.push(...lines),
      runProgram: async () => {},
    } as never,
    harness: "/h/check-harness.js",
    reveal: async () => {},
    nodePath: async () => "node",
    saveFiles: async () => {},
    // The same line labs-commands.ts gives createRunCheck.
    readFiles: async (_folder, s) =>
      (await reader.read(s.assignmentId, { allowOffline: true })).files,
    statusBar: { text: "", show: () => {}, hide: () => {} },
    name: "ProCodrr",
    freePort: async () => 4567,
    runChecks: async () =>
      ({
        results: [{ id: "a", name: "a", hidden: false, passed: true, ms: 3 }],
        durationMs: 9,
      }) as CheckReport,
  });
  return { state, runCheckNow, attempts, written, reader };
}

describe("Run & check with the site unreachable", () => {
  for (const [name, down] of [
    ["no network", new ApiError(0, "Could not reach the site.")],
    [
      "the API down behind the proxy (5xx)",
      new ApiError(502, "x answered 502."),
    ],
  ] as const) {
    it(`makes an attempt that waits to be sent: ${name}`, async () => {
      const { state, runCheckNow, attempts, written } = await wire(down);
      await runCheckNow.run(state, folder);

      const [attempt] = await attempts.list(`${SITE}|${ID}`);
      assert.equal(attempt?.status, "waiting");
      assert.equal(attempt?.passed, 1);
      // Sealed into the outbox with the kept key; nothing unsealed in memory.
      const queued = await readdir(join(root, "store", "outbox"));
      assert.equal(queued.filter((f) => f.endsWith(".json")).length, 1);
      assert.equal(await runCheckNow.pending(), 1);
      assert.ok(
        written.includes(
          "Passed on your computer. It is sent to ProCodrr when you are back online.",
        ),
        written.join("\n"),
      );
      assert.ok(
        !written.some((l) => l.includes("Could not reach the site")),
        written.join("\n"),
      );
    });
  }

  it("signed out, a downloaded lab still runs here, is never sent, and asks to sign in", async () => {
    const { state, runCheckNow, attempts, written } = await wire(
      new ApiError(401, "Not signed in"),
      null,
    );
    await runCheckNow.run(state, folder);
    const [attempt] = await attempts.list(`${SITE}|${ID}`);
    assert.equal(attempt?.passed, 1); // the checks ran on the disk files
    assert.equal(attempt?.status, "not-checked"); // never queued under whoever signs in later
    assert.equal(await runCheckNow.pending(), 0);
    assert.ok(
      written.some((l) => l.includes("Sign in")),
      written.join("\n"),
    );
  });

  it("still stops when online and local code differ", async () => {
    const { state, reader, runCheckNow } = await wire(
      new ApiError(0, "offline"),
    );
    const blocked = createLabReader({
      folderOf: async () => folder,
      check: async () => "blocked",
      saveDirty: async () => {},
      flush: async () => "nothing",
    });
    await assert.rejects(
      blocked.read(state.assignmentId, { allowOffline: true }),
      /differ/,
    );
    // The website panel's own read keeps asking the site.
    await assert.rejects(
      reader.read(state.assignmentId),
      /Could not reach the site/,
    );
    assert.equal(await runCheckNow.pending(), 0);
  });
});
