import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";

import { ApiError, WrongAccountError } from "../api.ts";
import {
  COMPARE,
  KEEP_LOCAL,
  KEEP_MY_FILES,
  MIN_GAP_MS,
  QUIET_MS,
  REFRESH_STARTER,
  RETRY_429_MS,
  RETRY_MS,
  USE_ONLINE,
  createLabSync,
  decideSync,
} from "../lab-sync.ts";
import { readLabState, writeLabState, type LabState } from "../lab-state.ts";
import { sha256 } from "../local-fs.ts";

const SITE = "https://learn.example.com";
const uuid = () => crypto.randomUUID();
const SYNCED = "2026-12-16T10:00:00.000Z";
const LATER = "2026-12-16T10:05:00.000Z";

describe("decideSync", () => {
  const versionId = uuid();
  const state = (over: Partial<LabState> = {}): LabState => ({
    site: SITE,
    courseId: uuid(),
    lessonId: null,
    assignmentId: uuid(),
    versionId,
    kind: "function",
    entry: "index.js",
    syncedAt: SYNCED,
    files: { "index.js": sha256("A") },
    readOnly: {},
    ...over,
  });
  const draft = (text: string, updatedAt: string) => ({
    files: [{ path: "index.js", content: text }],
    updatedAt,
  });
  const decide = (
    disk: Record<string, string | undefined>,
    online: {
      draft?: ReturnType<typeof draft> | null;
      versionId?: string;
      editable?: string[];
    },
    s = state(),
  ) =>
    decideSync({
      state: s,
      disk,
      online: {
        versionId: online.versionId ?? versionId,
        editable: online.editable ?? ["index.js"],
        draft: online.draft ?? null,
      },
    }).action;
  const A = { "index.js": sha256("A") };
  const B = { "index.js": sha256("B") };

  it("no newer draft: none when the disk is as synced, push when it changed", () => {
    assert.equal(decide(A, {}), "none");
    assert.equal(decide(B, {}), "push");
  });
  it("a draft at exactly the synced time is not newer", () => {
    assert.equal(decide(A, { draft: draft("C", SYNCED) }), "none");
    assert.equal(decide(B, { draft: draft("C", SYNCED) }), "push");
  });
  it("a newer draft: pull when local is unchanged, ask when it changed too", () => {
    assert.equal(decide(A, { draft: draft("C", LATER) }), "pull");
    assert.equal(decide(B, { draft: draft("C", LATER) }), "ask");
  });
  it("a newer draft the disk already holds is recorded, even if local changed", () => {
    assert.deepEqual(
      decideSync({
        state: state(),
        disk: { "index.js": sha256("C") },
        online: { versionId, editable: ["index.js"], draft: draft("C", LATER) },
      }),
      { action: "record", syncedAt: LATER },
    );
  });
  it("a newer draft with the content we last synced (a submit moved the time): push if local changed, else record, never ask", () => {
    assert.equal(decide(B, { draft: draft("A", LATER) }), "push");
    assert.deepEqual(
      decideSync({
        state: state(),
        disk: A,
        online: { versionId, editable: ["index.js"], draft: draft("A", LATER) },
      }),
      { action: "record", syncedAt: LATER },
    );
  });
  it("a newer draft with other content and a local change still asks", () => {
    assert.equal(decide(B, { draft: draft("C", LATER) }), "ask");
  });
  it("a deleted file and a new editable file both count as local changes", () => {
    assert.equal(decide({ "index.js": undefined }, {}), "push");
    assert.equal(
      decide({ ...A, "b.js": sha256("x") }, { editable: ["index.js", "b.js"] }),
      "push",
    );
  });
  it("another version is new-version, whatever the disk says", () => {
    assert.equal(
      decide(B, { versionId: uuid(), draft: draft("C", LATER) }),
      "new-version",
    );
    assert.equal(decide(A, { versionId: uuid() }), "new-version");
  });
  it("never synced with a draft online and no local change: pull", () => {
    assert.equal(
      decide(A, { draft: draft("C", LATER) }, state({ syncedAt: null })),
      "pull",
    );
  });
});

// A hand-driven clock and timers: nothing here waits for real time.
function clock() {
  let t = 1_000_000;
  const pending = new Map<number, { fn: () => void; ms: number }>();
  const delays: number[] = [];
  let next = 1;
  return {
    now: () => t,
    advance: (ms: number) => void (t += ms),
    pending,
    delays,
    timers: {
      setTimeout: (fn: () => void, ms: number) => {
        delays.push(ms);
        pending.set(next, { fn, ms });
        return next++;
      },
      clearTimeout: (h: unknown) => void pending.delete(h as number),
    },
    /** Run the one waiting timer, as the clock reaching it would. */
    fire() {
      const [id, timer] = [...pending][0]!;
      pending.delete(id);
      timer.fn();
    },
  };
}

const until = async (cond: () => boolean | Promise<boolean>) => {
  for (let i = 0; i < 400 && !(await cond()); i++)
    await new Promise((r) => setTimeout(r, 5));
  assert.ok(await cond(), "condition not reached");
};

describe("lab sync", () => {
  const made: string[] = [];
  after(async () => {
    for (const d of made) await rm(d, { recursive: true, force: true });
  });

  const versionId = uuid();
  const assignmentId = uuid();

  async function labFolder(local = "A", extra: Partial<LabState> = {}) {
    const dir = await realpath(
      await mkdtemp(join(tmpdir(), "veolms-labsync-")),
    );
    made.push(dir);
    await writeFile(join(dir, "index.js"), local);
    await writeLabState(dir, {
      site: SITE,
      courseId: uuid(),
      lessonId: null,
      assignmentId,
      versionId,
      kind: "function",
      entry: "index.js",
      syncedAt: SYNCED,
      files: { "index.js": sha256("A") },
      readOnly: { "spec.json": sha256("{}") },
      ...extra,
    });
    return dir;
  }

  type Online = {
    versionId?: string;
    editable?: { path: string; content: string }[];
    draft?: { text: string; at: string; versionId?: string } | null;
  };
  function harness(online: Online = {}) {
    const c = clock();
    const puts: { path: string; body: any }[] = [];
    const questions: { message: string; choices: string[] }[] = [];
    const compares: unknown[] = [];
    const errors: string[] = [];
    const answers: (string | undefined)[] = [];
    const h = {
      c,
      puts,
      questions,
      compares,
      errors,
      answers,
      online,
      gets: 0,
      /** Who is signed in; a call made for another account is refused, as the real one does. */
      who: undefined as string | undefined,
      putError: undefined as Error | undefined,
      getError: undefined as Error | undefined,
      /** Held PUTs wait here: lets a test change a file while one is in flight. */
      putGate: undefined as Promise<void> | undefined,
      saveTyped: async (_folder: string): Promise<boolean> => false,
      askImpl: undefined as
        | ((message: string, choices: string[]) => Promise<string | undefined>)
        | undefined,
      savedAt: "2026-12-16T10:09:00.000Z",
      /** Coding time waiting to go up, and the sites that counted some. */
      seconds: 0,
      credited: [] as string[],
    };
    const only = (account?: string) => {
      if (account !== undefined && account !== h.who)
        throw new WrongAccountError(SITE);
    };
    const api = {
      account: async () => h.who,
      get: async (_s: string, _p: string, _z: unknown, account?: string) => {
        only(account);
        h.gets++;
        if (h.getError) throw h.getError;
        const o = h.online;
        return {
          assignmentId,
          courseId: uuid(),
          lessonId: null,
          title: "Sum",
          kind: "function",
          entry: { file: "index.js", name: "sum" },
          versionId: o.versionId ?? versionId,
          editable: o.editable ?? [{ path: "index.js", content: "STARTER" }],
          readOnly: [{ path: "spec.json", content: "{}" }],
          draft: o.draft
            ? {
                versionId: o.draft.versionId ?? o.versionId ?? versionId,
                files: [{ path: "index.js", content: o.draft.text }],
                updatedAt: o.draft.at,
              }
            : null,
        };
      },
      put: async (
        _site: string,
        path: string,
        body: unknown,
        _z: unknown,
        account?: string,
      ) => {
        only(account);
        puts.push({ path, body });
        await h.putGate;
        if (h.putError) throw h.putError;
        return { savedAt: h.savedAt };
      },
    } as never;
    const sync = createLabSync({
      api,
      now: c.now,
      timers: c.timers,
      ask: async (message, choices) => {
        questions.push({ message, choices });
        return h.askImpl ? h.askImpl(message, choices) : answers.shift();
      },
      compare: async (_folder, pairs) => void compares.push(pairs),
      showError: (m) => void errors.push(m),
      saveTyped: (folder) => h.saveTyped(folder),
      active: {
        take: () => {
          const taken = h.seconds;
          h.seconds = 0;
          return taken;
        },
        giveBack: (_folder, seconds) => void (h.seconds += seconds),
        credited: (site) => void h.credited.push(site),
      },
    });
    return Object.assign(h, { sync });
  }

  const stateOf = async (dir: string) => (await readLabState(dir))!;

  it("check pull: the draft text replaces the file, state follows, no backup, no question", async () => {
    const dir = await labFolder("A");
    const h = harness({ draft: { text: "C", at: LATER } });
    assert.equal(h.sync.pulls(dir), 0);
    assert.equal(await h.sync.check(dir, { wait: true }), "pulled");
    assert.equal(h.sync.pulls(dir), 1); // files read before this are old
    assert.equal(await h.sync.check(dir, { wait: true }), "none");
    assert.equal(h.sync.pulls(dir), 1);
    assert.equal(await readFile(join(dir, "index.js"), "utf8"), "C");
    const state = await stateOf(dir);
    assert.equal(state.syncedAt, LATER);
    assert.equal(state.files["index.js"], sha256("C"));
    assert.deepEqual(h.questions, []);
    assert.deepEqual(
      (await readdir(dir)).filter((n) => n.includes("backup")),
      [],
    );
  });

  it("one learner's code never goes into another learner's draft", async () => {
    const dir = await labFolder("A's work", { account: "A" });
    const h = harness();
    h.who = "B";
    assert.equal(await h.sync.check(dir, { wait: true }), "signed-out");
    assert.equal(h.gets, 0);
    assert.deepEqual(h.puts, []);
    assert.equal(await readFile(join(dir, "index.js"), "utf8"), "A's work");
    h.who = "A";
    assert.equal(await h.sync.check(dir, { wait: true }), "pushed");
  });

  it("a switch while a question is open uploads nothing as the new account", async () => {
    const dir = await labFolder("B", { account: "A" });
    const h = harness({ draft: { text: "C", at: LATER } });
    h.who = "A";
    h.askImpl = async () => {
      h.who = "B";
      return KEEP_LOCAL;
    };
    assert.equal(await h.sync.check(dir, { wait: true }), "signed-out");
    assert.deepEqual(h.puts, []);
  });

  it("a sync asked for by one account never gives an older folder to the next one", async () => {
    const dir = await labFolder("A's work");
    const h = harness();
    h.who = "B";
    assert.equal(
      await h.sync.check(dir, { wait: true, account: "A" }),
      "signed-out",
    );
    assert.deepEqual(h.puts, []);
    assert.equal((await stateOf(dir)).account, undefined);
  });

  it("a folder from an older version belongs to the first account that syncs it", async () => {
    const dir = await labFolder("A");
    const h = harness();
    h.who = "A";
    assert.equal(await h.sync.check(dir, { wait: true }), "none");
    assert.equal((await stateOf(dir)).account, "A");
  });

  it("with the state file missing or corrupt nothing is touched", async () => {
    const dir = await labFolder("mine");
    await writeFile(join(dir, ".procodrr", "lab.json"), "{not json");
    const h = harness({ draft: { text: "C", at: LATER } });
    assert.equal(await h.sync.check(dir, { wait: true }), "none");
    assert.equal(await readFile(join(dir, "index.js"), "utf8"), "mine");
    assert.equal(h.gets, 0);
  });

  it("check push: sends the files, state keeps the sent hash and the saved time", async () => {
    const dir = await labFolder("B");
    const h = harness();
    assert.equal(await h.sync.check(dir, { wait: true }), "pushed");
    assert.equal(h.puts.length, 1);
    assert.equal(h.puts[0]!.path, `/coding-assignments/${assignmentId}/draft`);
    assert.deepEqual(h.puts[0]!.body, {
      versionId,
      files: [{ path: "index.js", content: "B" }],
    });
    const state = await stateOf(dir);
    assert.equal(state.syncedAt, h.savedAt);
    assert.equal(state.files["index.js"], sha256("B"));
  });

  it("coding time goes up with the code, and comes back when the upload fails", async () => {
    const dir = await labFolder("B");
    const h = harness();
    h.seconds = 40;
    h.putError = new ApiError(0, "offline");
    assert.equal(await h.sync.check(dir, { wait: true }), "offline");
    assert.equal(h.seconds, 40);
    assert.deepEqual(h.credited, []);
    h.putError = undefined;
    assert.equal(await h.sync.check(dir, { wait: true }), "pushed");
    assert.equal(h.puts[1]!.body.activeSeconds, 40);
    assert.equal(h.seconds, 0);
    assert.deepEqual(h.credited, [SITE]);
  });

  it("sendTime: the time goes up even when the code has not changed", async () => {
    const dir = await labFolder("A");
    const h = harness();
    h.seconds = 60;
    await h.sync.sendTime(dir);
    assert.equal(h.puts[0]!.body.activeSeconds, 60);
    assert.deepEqual(h.credited, [SITE]);
  });

  it("sendTime: a newer online draft is left for the next sync: nothing asked, no file replaced", async () => {
    for (const mine of ["A", "mine"]) {
      const dir = await labFolder(mine);
      const h = harness({ draft: { text: "C", at: LATER } });
      h.seconds = 60;
      await h.sync.sendTime(dir);
      assert.equal(await readFile(join(dir, "index.js"), "utf8"), mine);
      assert.deepEqual([h.puts, h.questions, h.seconds], [[], [], 60]);
    }
  });

  it("the state holds the hash of what was sent when the file changes during the PUT", async () => {
    const dir = await labFolder("B");
    const h = harness();
    let release!: () => void;
    h.putGate = new Promise<void>((r) => (release = r));
    const running = h.sync.check(dir, { wait: true });
    await until(() => h.puts.length === 1);
    await writeFile(join(dir, "index.js"), "B2");
    release();
    assert.equal(await running, "pushed");
    assert.equal((await stateOf(dir)).files["index.js"], sha256("B"));
    // The change made during the upload is still to go.
    assert.equal(await h.sync.check(dir, { wait: true }), "pushed");
    assert.equal(h.puts[1]!.body.files[0].content, "B2");
  });

  it("ask, Use the online code: local text kept as .local-backup, online text on disk", async () => {
    const dir = await labFolder("B");
    const h = harness({ draft: { text: "C", at: LATER } });
    h.answers.push(USE_ONLINE);
    assert.equal(await h.sync.check(dir, { wait: true }), "resolved");
    assert.equal(
      h.questions[0]!.message,
      'The online code for "Sum" is newer than your local code, and you changed it here too.',
    );
    assert.deepEqual(h.questions[0]!.choices, [
      KEEP_LOCAL,
      USE_ONLINE,
      COMPARE,
    ]);
    assert.equal(await readFile(join(dir, "index.js"), "utf8"), "C");
    assert.equal(
      await readFile(join(dir, "index.js.local-backup"), "utf8"),
      "B",
    );
    const state = await stateOf(dir);
    assert.equal(state.syncedAt, LATER);
    assert.equal(state.files["index.js"], sha256("C"));
  });

  it("ask, Keep my local code: the PUT is sent and the disk is unchanged", async () => {
    const dir = await labFolder("B");
    const h = harness({ draft: { text: "C", at: LATER } });
    h.answers.push(KEEP_LOCAL);
    assert.equal(await h.sync.check(dir, { wait: true }), "resolved");
    assert.equal(h.puts.length, 1);
    assert.equal(await readFile(join(dir, "index.js"), "utf8"), "B");
  });

  it("ask, Compare: shows the online text, then asks again and the second answer decides", async () => {
    const dir = await labFolder("B");
    const h = harness({ draft: { text: "C", at: LATER } });
    h.answers.push(COMPARE, USE_ONLINE);
    assert.equal(await h.sync.check(dir, { wait: true }), "resolved");
    assert.deepEqual(h.compares, [[{ path: "index.js", online: "C" }]]);
    assert.equal(h.questions.length, 2);
    assert.equal(await readFile(join(dir, "index.js"), "utf8"), "C");
  });

  it("a dismissed question changes nothing and pauses the folder until the next check", async () => {
    const dir = await labFolder("B");
    const h = harness({ draft: { text: "C", at: LATER } });
    h.answers.push(undefined);
    assert.equal(await h.sync.check(dir, { wait: true }), "blocked");
    assert.equal(await readFile(join(dir, "index.js"), "utf8"), "B");
    assert.deepEqual(h.puts, []);
    h.sync.markDirty(dir);
    assert.equal(h.c.pending.size, 0);
    h.answers.push(KEEP_LOCAL);
    await h.sync.check(dir, { wait: true });
    h.sync.markDirty(dir);
    assert.equal(h.c.pending.size, 1);
  });

  it("typing that is not saved yet is never replaced by online code: it is saved first, then asked about", async () => {
    const dir = await labFolder("A");
    const h = harness({ draft: { text: "C", at: LATER } });
    let typed: string | undefined = "typed here";
    h.saveTyped = async (folder) => {
      if (typed === undefined) return false;
      await writeFile(join(folder, "index.js"), typed);
      typed = undefined;
      return true;
    };
    h.answers.push(KEEP_LOCAL);
    assert.equal(await h.sync.check(dir, { wait: true }), "resolved");
    assert.equal(h.questions.length, 1);
    assert.equal(await readFile(join(dir, "index.js"), "utf8"), "typed here");
    assert.equal(h.puts[0]!.body.files[0].content, "typed here");
  });

  it("an ordinary upload does not save what is still being typed", async () => {
    const dir = await labFolder("B");
    const h = harness();
    h.saveTyped = async () => assert.fail("nothing to save for an upload");
    assert.equal(await h.sync.check(dir, { wait: true }), "pushed");
  });

  it("tells from this computer alone whether a lab was changed since it was synced", async () => {
    const h = harness();
    assert.equal(await h.sync.changedHere(await labFolder("A")), false);
    assert.equal(await h.sync.changedHere(await labFolder("B")), true);
    const gone = await labFolder("A");
    await rm(join(gone, "index.js"));
    assert.equal(await h.sync.changedHere(gone), true);
    assert.equal(h.gets, 0);
  });

  it("wait:false with a conflict returns blocked at once, the question stays open and is asked once", async () => {
    const dir = await labFolder("B");
    const h = harness({ draft: { text: "C", at: LATER } });
    let answer!: (v: string | undefined) => void;
    h.askImpl = () => new Promise((r) => (answer = r));
    assert.equal(await h.sync.check(dir, { wait: false }), "blocked");
    assert.equal(await h.sync.check(dir, { wait: false }), "blocked");
    // Saves while the question is open schedule nothing.
    h.sync.markDirty(dir);
    assert.equal(h.c.pending.size, 0);
    assert.equal(h.questions.length, 1);
    answer(USE_ONLINE);
    await until(async () => (await readLabState(dir))?.syncedAt === LATER);
    assert.equal(await readFile(join(dir, "index.js"), "utf8"), "C");
    assert.equal(
      await readFile(join(dir, "index.js.local-backup"), "utf8"),
      "B",
    );
  });

  it("new version, Refresh starter files: new starter written, differing local files kept, version updated", async () => {
    const dir = await labFolder("mine");
    const v2 = uuid();
    const h = harness({ versionId: v2 });
    h.answers.push(REFRESH_STARTER);
    assert.equal(await h.sync.check(dir, { wait: true }), "resolved");
    assert.equal(
      h.questions[0]!.message,
      '"Sum" was updated by its author. Refresh the starter files? Your files are kept as .local-backup copies.',
    );
    assert.deepEqual(h.questions[0]!.choices, [REFRESH_STARTER, KEEP_MY_FILES]);
    assert.equal(await readFile(join(dir, "index.js"), "utf8"), "STARTER");
    assert.equal(
      await readFile(join(dir, "index.js.local-backup"), "utf8"),
      "mine",
    );
    const state = await stateOf(dir);
    assert.equal(state.versionId, v2);
    assert.equal(state.files["index.js"], sha256("STARTER"));
  });

  it("new version, Keep my files: files untouched, version updated, no PUT", async () => {
    const dir = await labFolder("mine");
    const v2 = uuid();
    const h = harness({ versionId: v2 });
    h.answers.push(KEEP_MY_FILES);
    assert.equal(await h.sync.check(dir, { wait: true }), "resolved");
    assert.equal(await readFile(join(dir, "index.js"), "utf8"), "mine");
    assert.equal((await stateOf(dir)).versionId, v2);
    assert.deepEqual(h.puts, []);
  });

  it("uploads only the server's editable paths, never a path the state file adds", async () => {
    // An old version's file, and a path an edited lab.json could name.
    const dir = await labFolder("B", {
      files: {
        "index.js": sha256("A"),
        "old.js": sha256("old"),
        "notes/other.js": sha256("x"),
      },
    });
    await writeFile(join(dir, "old.js"), "old, edited");
    await mkdir(join(dir, "notes"), { recursive: true });
    await writeFile(join(dir, "notes", "other.js"), "x, edited");
    const h = harness();
    assert.equal(await h.sync.check(dir, { wait: true }), "pushed");
    assert.deepEqual(h.puts[0]!.body.files, [
      { path: "index.js", content: "B" },
    ]);
    assert.deepEqual(Object.keys((await stateOf(dir)).files), ["index.js"]);
    // Edits to those extra files alone are not a reason to upload.
    await writeFile(join(dir, "old.js"), "old, edited again");
    assert.equal(await h.sync.check(dir, { wait: true }), "none");
    assert.equal(h.puts.length, 1);
  });

  it("a pull keeps local text that differs from the synced text by even one character", async () => {
    const dir = await labFolder("A ");
    const h = harness({ draft: { text: "C", at: LATER } });
    h.answers.push(USE_ONLINE);
    assert.equal(await h.sync.check(dir, { wait: true }), "resolved");
    assert.equal(await readFile(join(dir, "index.js"), "utf8"), "C");
    assert.equal(
      await readFile(join(dir, "index.js.local-backup"), "utf8"),
      "A ",
    );
  });

  it("text typed while the question is open is kept as a backup by Use the online code", async () => {
    const dir = await labFolder("B");
    const h = harness({ draft: { text: "C", at: LATER } });
    let answer!: (v: string) => void;
    h.askImpl = () => new Promise((r) => (answer = r));
    assert.equal(await h.sync.check(dir, { wait: false }), "blocked");
    await writeFile(join(dir, "index.js"), "typed while the question was open");
    answer(USE_ONLINE);
    await until(async () => (await readLabState(dir))?.syncedAt === LATER);
    assert.equal(await readFile(join(dir, "index.js"), "utf8"), "C");
    assert.equal(
      await readFile(join(dir, "index.js.local-backup"), "utf8"),
      "typed while the question was open",
    );
  });

  describe("upload timing", () => {
    it("markDirty twice within the quiet time: one timer of 2000 ms and one PUT", async () => {
      const dir = await labFolder("B");
      const h = harness();
      h.sync.markDirty(dir);
      h.c.advance(500);
      h.sync.markDirty(dir);
      assert.equal(h.c.pending.size, 1);
      assert.equal(h.c.delays.at(-1), QUIET_MS);
      h.c.fire();
      await until(() => h.puts.length === 1);
      assert.equal(h.c.pending.size, 0);
    });

    it("a second upload waits until 10 500 ms after the first", async () => {
      const dir = await labFolder("B");
      const h = harness();
      h.sync.markDirty(dir);
      h.c.fire();
      await until(() => h.puts.length === 1);
      await writeFile(join(dir, "index.js"), "B2");
      h.c.advance(3000);
      h.sync.markDirty(dir);
      assert.equal(h.c.delays.at(-1), MIN_GAP_MS - 3000);
      h.c.advance(MIN_GAP_MS - 3000);
      h.c.fire();
      await until(() => h.puts.length === 2);
    });

    it("typing without a pause never gets past 6 saves a minute", async () => {
      const dir = await labFolder("B");
      const h = harness();
      const sentAt: number[] = [];
      const start = h.c.now();
      for (let i = 0; i < 8; i++) {
        await writeFile(join(dir, "index.js"), `text ${i}`);
        h.sync.markDirty(dir);
        const before = h.puts.length;
        // Time passes up to the timer, which then fires.
        h.c.advance(h.c.pending.values().next().value!.ms);
        h.c.fire();
        await until(() => h.puts.length === before + 1);
        sentAt.push(h.c.now() - start);
      }
      for (let i = 1; i < sentAt.length; i++)
        assert.ok(sentAt[i]! - sentAt[i - 1]! >= MIN_GAP_MS);
      assert.ok(sentAt[5]! - sentAt[0]! >= 5 * MIN_GAP_MS);
    });

    it("check says offline, not blocked, when the site cannot be reached", async () => {
      const dir = await labFolder("B");
      const h = harness();
      h.getError = new ApiError(0, "offline");
      assert.equal(await h.sync.check(dir, { wait: false }), "offline");
      assert.equal(await h.sync.check(dir, { wait: true }), "offline");
      h.getError = new ApiError(503, "down");
      assert.equal(await h.sync.check(dir, { wait: false }), "offline");
      h.getError = new ApiError(429, "slow down");
      assert.equal(await h.sync.check(dir, { wait: false }), "offline");
      // The 429 retry is unchanged.
      assert.equal(h.c.delays.at(-1), RETRY_429_MS);
    });

    it("check says failed, not offline, when the site answers and refuses", async () => {
      const dir = await labFolder("B");
      const h = harness();
      h.getError = new ApiError(403, "no access");
      assert.equal(await h.sync.check(dir, { wait: false }), "failed");
      assert.deepEqual(h.errors, ["no access"]);
    });

    it("check says signed-out for a 401: no error shown, nothing retried", async () => {
      const dir = await labFolder("B");
      const h = harness();
      h.getError = new ApiError(401, "Signed out of the site.");
      assert.equal(await h.sync.check(dir, { wait: false }), "signed-out");
      assert.deepEqual(h.errors, []);
      assert.equal(h.c.pending.size, 0);
    });

    it("check says error, not failed, when this computer's files could not be read", async () => {
      const dir = await labFolder("mine");
      const h = harness({ versionId: uuid() });
      h.askImpl = async () => {
        throw new Error("EBUSY");
      };
      assert.equal(await h.sync.check(dir, { wait: true }), "error");
      assert.deepEqual(h.errors, [
        "The lab files could not be synced. Check the folder.",
      ]);
    });

    it("a 429 keeps the files and retries after 15 s without losing them", async () => {
      const dir = await labFolder("B");
      const h = harness();
      h.putError = new ApiError(429, "slow down");
      h.sync.markDirty(dir);
      h.c.fire();
      await until(() => h.c.pending.size === 1);
      assert.equal(h.c.delays.at(-1), RETRY_429_MS);
      assert.deepEqual(h.errors, []);
      h.putError = undefined;
      h.c.advance(RETRY_429_MS);
      h.c.fire();
      await until(() => h.puts.length === 2);
      assert.deepEqual(h.puts[1]!.body.files, [
        { path: "index.js", content: "B" },
      ]);
    });

    it("a 429 on the GET keeps the files dirty and tries again later", async () => {
      const dir = await labFolder("B");
      const h = harness();
      h.getError = new ApiError(429, "slow down");
      h.sync.markDirty(dir);
      h.c.fire();
      await until(() => h.c.pending.size === 1);
      assert.equal(h.c.delays.at(-1), RETRY_429_MS);
      assert.deepEqual(h.errors, []);
      assert.equal(h.puts.length, 0);
      h.getError = undefined;
      h.c.advance(RETRY_429_MS);
      h.c.fire();
      await until(() => h.puts.length === 1);
      assert.deepEqual(h.puts[0]!.body.files, [
        { path: "index.js", content: "B" },
      ]);
    });

    it("a 500 or no answer retries after 30 s", async () => {
      for (const status of [500, 0]) {
        const dir = await labFolder("B");
        const h = harness();
        h.putError = new ApiError(status, "down");
        h.sync.markDirty(dir);
        h.c.fire();
        await until(() => h.c.pending.size === 1);
        assert.equal(h.c.delays.at(-1), RETRY_MS);
      }
    });

    it("a 403, 404 or 409 shows the message once and schedules no retry", async () => {
      for (const status of [403, 404, 409]) {
        const dir = await labFolder("B");
        const h = harness();
        h.putError = new ApiError(status, `answered ${status}`);
        h.sync.markDirty(dir);
        h.c.fire();
        await until(() => h.errors.length === 1);
        assert.deepEqual(h.errors, [`answered ${status}`]);
        assert.equal(h.c.pending.size, 0);
      }
    });

    it("a check uploads what was marked, so it is not uploaded again; a 429 is tried again later", async () => {
      const dir = await labFolder("B");
      const h = harness();
      h.sync.markDirty(dir);
      assert.equal(await h.sync.check(dir, { wait: true }), "pushed");
      h.c.fire();
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(h.gets, 1);
      assert.equal(h.puts.length, 1);
      await writeFile(join(dir, "index.js"), "B2");
      h.putError = new ApiError(429, "slow down");
      assert.equal(await h.sync.check(dir, { wait: true }), "offline");
      assert.equal(h.c.pending.size, 1);
    });

    it("dispose clears the waiting timer", async () => {
      const dir = await labFolder("B");
      const h = harness();
      h.sync.markDirty(dir);
      h.sync.dispose();
      assert.equal(h.c.pending.size, 0);
    });
  });

  it("more than 10 files or a file over 64 KB: only allowed files go, the skipped path is named", async () => {
    const dir = await labFolder("B");
    const paths = Array.from({ length: 11 }, (_, i) => `f${i}.js`);
    for (const p of paths) await writeFile(join(dir, p), "x");
    const h = harness({
      editable: [
        { path: "index.js", content: "S" },
        ...paths.map((path) => ({ path, content: "" })),
      ],
    });
    await h.sync.check(dir, { wait: true });
    assert.equal(h.puts[0]!.body.files.length, 10);
    assert.equal(h.errors.length, 1);
    assert.match(h.errors[0]!, /f9\.js/);

    const big = await labFolder("B");
    await writeFile(join(big, "big.js"), "x".repeat(64 * 1024 + 1));
    const h2 = harness({
      editable: [
        { path: "index.js", content: "S" },
        { path: "big.js", content: "" },
      ],
    });
    await h2.sync.check(big, { wait: true });
    assert.deepEqual(
      h2.puts[0]!.body.files.map((f: { path: string }) => f.path),
      ["index.js"],
    );
    assert.match(h2.errors[0]!, /big\.js/);
  });

  it("paths in the state file or from the server are checked: unsafe ones are skipped", async () => {
    const dir = await labFolder("B", {
      files: {
        "index.js": sha256("A"),
        "../escape.js": sha256("x"),
        ".git/config": sha256("x"),
      },
    });
    const h = harness({
      editable: [
        { path: "index.js", content: "S" },
        { path: "../evil.js", content: "" },
      ],
      draft: null,
    });
    assert.equal(await h.sync.check(dir, { wait: true }), "pushed");
    assert.deepEqual(
      h.puts[0]!.body.files.map((f: { path: string }) => f.path),
      ["index.js"],
    );
    const outside = join(dir, "..", "escape.js");
    await assert.rejects(readFile(outside, "utf8"));
    assert.deepEqual(Object.keys((await stateOf(dir)).files), ["index.js"]);
  });

  it("a draft file for a path the server does not list as editable is never written", async () => {
    const dir = await labFolder("A");
    await mkdir(join(dir, "src"), { recursive: true });
    const h = harness();
    h.online = {
      draft: { text: "C", at: LATER },
      editable: [{ path: "other.js", content: "o" }],
    };
    // Draft names index.js, but only other.js is editable: index.js is ignored.
    assert.equal(await h.sync.check(dir, { wait: true }), "recorded");
    assert.equal(await readFile(join(dir, "index.js"), "utf8"), "A");
  });
});
