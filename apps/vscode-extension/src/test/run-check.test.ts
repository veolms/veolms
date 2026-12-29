import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

import type { CheckReport, CheckResult } from "@veolms/code-checker";
import { generateSealingKeyPair, openAttempt } from "@veolms/code-checker/seal";
import { attemptPlainSchema, type AttemptEnvelope } from "@veolms/contracts";

import { ApiError, WrongAccountError } from "../api.ts";
import { mayMove, type Attempt } from "../attempts.ts";
import type { LabState } from "../lab-state.ts";
import { NOT_DOWNLOADED, type LabSuite } from "../lab-suite.ts";
import { checkNode, nodeStopped, RunStopped, showLab } from "../lab-run.ts";
import { createOutbox } from "../outbox.ts";
import { createLazyTerminal } from "../lazy-terminal.ts";
import { createRunCheck, uuidv7, type RunState } from "../run-check.ts";

const SITE = "https://x.test";
const ID = "11111111-1111-4111-8111-111111111111";
const VERSION = "22222222-2222-4222-8222-222222222222";

const OTHER = "44444444-4444-4444-8444-444444444444";
const lab = (kind: "function" | "node", assignmentId = ID): LabState => ({
  site: SITE,
  courseId: "33333333-3333-4333-8333-333333333333",
  lessonId: "l1",
  assignmentId,
  versionId: VERSION,
  kind,
  entry: "main.js",
  syncedAt: null,
  files: { "main.js": "h" },
  readOnly: {},
});

const suiteOf = (kind: "function" | "node"): LabSuite => ({
  assignmentId: ID,
  versionId: VERSION,
  suiteHash: "sh",
  title: "T",
  statement: "",
  kind,
  entry: { file: "main.js" },
  // The server names a test by its id: names and hidden come from here.
  tests: {
    format: "cases",
    cases: ["a", "b"].map((id) => ({ id, name: id, hidden: false })),
  } as never,
  supportFiles: [],
  readOnlyFiles: [],
  hints: [],
  settings: { showHiddenInputs: false } as never,
});

const KEYS = generateSealingKeyPair();
const KEY = { kid: "k1", publicKey: KEYS.publicKey };
const open = (envelope: AttemptEnvelope) =>
  openAttempt(envelope, { k1: KEYS.privateKey });

const result = (id: string, passed: boolean): CheckResult => ({
  id,
  name: id,
  hidden: false,
  passed,
  ms: 3,
  message: passed ? undefined : "no",
});

function setup(
  opts: {
    kind?: "function" | "node";
    suite?: boolean;
    results?: CheckResult[][];
    post?: () => Promise<unknown>;
    nodePath?: () => Promise<string>;
    addThrows?: boolean;
    /** The sealing key; none by default means the site has no key. */
    key?: boolean;
    /** The outbox still holds the attempt after a send (offline). */
    stillQueued?: boolean;
    /** What GET .../attempts/:id answers; throws offline by default. */
    get?: (path: string) => Promise<unknown>;
    streamLive?: boolean;
    /** The site the live stream is open for; default: the lab's own. */
    streamFor?: string;
    /** Who made the attempt; null: nobody was signed in. */
    author?: string | null;
    /** What comparing with the site's code brings; default: nothing newer there. */
    compare?: () => Promise<string>;
    /** How often the site's code has replaced the files here. */
    pulls?: () => number;
  } = {},
) {
  const kind = opts.kind ?? "function";
  const calls: string[] = [];
  const written: string[] = [];
  const attemptsAdded: Attempt[] = [];
  // Whose log each write was told to go to (undefined: not named).
  const addedFor: unknown[] = [];
  const statusWho: unknown[] = [];
  const statuses: Array<[string, string]> = [];
  const queued: Array<{
    attemptId: string;
    envelope: AttemptEnvelope;
    author?: string;
  }> = [];
  let flushes = 0;
  const posts: Array<{ path: string; body: any }> = [];
  const programs: any[] = [];
  const runs: Array<{ signal?: AbortSignal }> = [];
  const inputs: any[] = [];
  const some: any[] = [];
  const whole: any[] = [];
  const interrupts: Array<() => void> = [];
  const gets: string[] = [];
  const timers: Array<() => void> = [];
  const timerMs: number[] = [];
  const reports: Array<[number, number]> = [];
  let cleared = 0;
  const refreshed: string[] = [];
  const revealed: string[] = [];
  const stateWrites: unknown[][] = [];
  const bar = {
    text: "",
    show: () => calls.push("show"),
    hide: () => calls.push("hide"),
    dropPage: () => calls.push("dropPage"),
  };
  let runIndex = 0;
  const deps = {
    api: {
      account: async () =>
        opts.author === null ? undefined : (opts.author ?? "acct-A"),
      get: async (_s: string, path: string) => {
        // The lab's checks are fetched here too; only attempt asks are counted.
        if (opts.get && path.includes("/attempts/")) {
          gets.push(path);
          return opts.get(path);
        }
        throw new ApiError(0, "offline");
      },
      post: async (
        _s: string,
        path: string,
        _schema: unknown,
        body: unknown,
      ) => {
        posts.push({ path, body });
        if (opts.post) return opts.post();
        return { passed: true };
      },
    } as never,
    attempts: {
      add: async (
        _k: string,
        _f: unknown,
        report: CheckReport,
        _v: string,
        meta: any,
        who?: unknown,
      ) => {
        if (opts.addThrows) throw new Error("disk full");
        addedFor.push(who);
        const a: Attempt = {
          n: attemptsAdded.length + 1,
          at: new Date().toISOString(),
          versionId: VERSION,
          files: {},
          passed: report.results.filter((r) => r.passed).length,
          total: report.results.length,
          results: report.results,
          status: meta.status,
          attemptId: meta.attemptId,
          suiteHash: meta.suiteHash,
        };
        attemptsAdded.push(a);
        return a;
      },
      // Like the real store: a pending write never takes back a verdict; returns what is kept.
      setStatus: async (
        _k: string,
        id: string,
        status: string,
        server?: Attempt["server"],
        who?: unknown,
      ) => {
        statuses.push([id, status]);
        statusWho.push(who);
        const a = attemptsAdded.find((x) => x.attemptId === id);
        if (!a) return undefined;
        if (mayMove(a.status, status as never)) {
          a.status = status as never;
          if (server) a.server = server;
        }
        return { ...a };
      },
      list: async () => [...attemptsAdded].reverse(),
      // Like the store's index: one entry per unanswered attempt, for the account that made it.
      waiting: async () =>
        opts.author === null
          ? []
          : attemptsAdded
              .filter((a) => a.status === "waiting" || a.status === "checking")
              .map((a) => ({
                labKey: keyOf(ID),
                account: opts.author ?? "acct-A",
                attemptId: a.attemptId!,
              })),
      files: async () => [{ path: "main.js", content: "x" }],
    } as never,
    outbox: {
      add: async (
        _k: string,
        _s: string,
        _a: string,
        attemptId: string,
        envelope: AttemptEnvelope,
        author?: string,
      ) => void queued.push({ attemptId, envelope, author }),
      flush: async () => void flushes++,
      has: async () => opts.stillQueued ?? false,
      pending: async () => 0,
    },
    sealingKey: async () => (opts.key === false ? undefined : KEY),
    suites: {
      read: async () => (opts.suite === false ? undefined : suiteOf(kind)),
      write: async () => {},
      writeState: async (...a: unknown[]) => void stateWrites.push(a),
    },
    terminal: {
      show: () => calls.push("terminal.show"),
      clear: () => calls.push("clear"),
      onInterrupt: (l: () => void) => void interrupts.push(l),
      write: (lines: string[]) => written.push(...lines),
      runProgram: async (a: unknown) => {
        calls.push("program");
        programs.push(a);
        return "Hello from my server";
      },
    } as never,
    harness: "/h/check-harness.js",
    reveal: async (file: string) => {
      calls.push("reveal");
      revealed.push(file);
    },
    nodePath: opts.nodePath ?? (async () => "node"),
    saveFiles: async () => void calls.push("save"),
    sync: {
      check: async () => (await opts.compare?.()) ?? "none",
      pulls: () => opts.pulls?.() ?? 0,
    },
    readFiles: async () => [{ path: "main.js", content: "x" }],
    statusBar: bar,
    name: "ProCodrr",
    timers: {
      setTimeout: (fn: () => void, ms: number) => {
        timers.push(fn);
        timerMs.push(ms);
      },
    },
    refreshStrip: (k: string) => void refreshed.push(k),
    streamLive: (site: string) =>
      (opts.streamLive ?? false) && (opts.streamFor ?? site) === site,
    reportResult: (_lab: unknown, passed: number, total: number) => {
      reports.push([passed, total]);
      bar.text = "page";
    },
    clearResult: () => void cleared++,
    freePort: async () => 4567,
    checked: (run: unknown, picked: boolean) =>
      void (picked ? some : whole).push(run),
    runChecks: async (input: unknown, o: any) => {
      calls.push("checks");
      inputs.push(input);
      runs.push({ signal: o.signal });
      const rs = (opts.results ?? [[result("a", true)]])[runIndex++] ?? [];
      if (rs.length === 0 && opts.results)
        await new Promise((r) => o.signal.addEventListener("abort", r));
      for (const r of rs) o.onResult?.(r);
      return { results: rs, durationMs: 9 } as CheckReport;
    },
  };
  return {
    deps: deps as never,
    calls,
    written,
    attemptsAdded,
    addedFor,
    statusWho,
    statuses,
    queued,
    flushes: () => flushes,
    posts,
    programs,
    runs,
    inputs,
    some,
    whole,
    bar,
    interrupts,
    gets,
    timers,
    timerMs,
    refreshed,
    revealed,
    stateWrites,
    reports,
    cleared: () => cleared,
  };
}

describe("only the checks that were picked", () => {
  it("runs just those, and it is no try: nothing is kept, sent or counted", async () => {
    const t = setup({ results: [[result("b", false)]] });
    await createRunCheck(t.deps).runSome(lab("function"), "/f", ["b"]);
    assert.deepEqual(
      t.inputs.map((i) => i.tests.cases.map((c: { id: string }) => c.id)),
      [["b"]],
    );
    assert.ok(t.calls.indexOf("save") < t.calls.indexOf("checks"));
    assert.equal(t.attemptsAdded.length + t.queued.length + t.posts.length, 0);
    assert.deepEqual(t.reports, []);
    const said = t.written.join("\n");
    assert.match(said, /0 of 1 checks? passed/);
    assert.doesNotMatch(said, /attempt/);
    assert.match(said, /Press Run to check the whole lab\./);
    assert.deepEqual(
      t.some.map((r) => r.results.map((x: CheckResult) => x.id)),
      [["b"]],
    );
  });

  it("starts at once: the saved checks and the files here, nothing asked of the site", async () => {
    const t = setup({ results: [[result("a", true)], [result("a", true)]] });
    const rc = createRunCheck(t.deps);
    await rc.runSome(lab("function"), "/f", ["a"]); // the first one saves the checks
    const before = t.gets.length;
    await rc.runSome(lab("function"), "/f", ["a"]);
    assert.equal(t.gets.length, before);
  });

  it("tells which code the results are for: as it was when the files were read", async () => {
    const t = setup();
    let edits = 0;
    (t.deps as any).saveFiles = async () => void edits++; // a format on save
    (t.deps as any).edits = () => edits;
    const { runChecks } = t.deps as any;
    (t.deps as any).runChecks = (...args: unknown[]) => {
      edits = 9; // typed on while they run
      return runChecks(...args);
    };
    const rc = createRunCheck(t.deps);
    await rc.runSome(lab("function"), "/f", ["a"]);
    assert.equal((t.some[0] as any).edits, 1);
    edits = 0;
    await rc.run(lab("function"), "/f");
    assert.equal((t.whole[0] as any).edits, 1);
  });

  it("takes the last whole run's word off the status bar", async () => {
    const t = setup({ results: [[result("a", true)], [result("a", false)]] });
    const rc = createRunCheck(t.deps);
    await rc.run(lab("function"), "/f");
    t.calls.length = 0;
    await rc.runSome(lab("function"), "/f", ["a"]);
    assert.ok(t.calls.includes("hide"));
  });

  it("runs in this lab though another lab is still being checked", async () => {
    const t = setup({ results: [[], [result("a", true)]] });
    const rc = createRunCheck(t.deps);
    const other = rc.run({ ...lab("function"), assignmentId: "z" }, "/z");
    await new Promise((r) => setTimeout(r, 20));
    await rc.runSome(lab("function"), "/f", ["a"]);
    assert.equal(t.some.length, 1);
    await other;
  });

  it("shows nothing when another learner signed in meanwhile", async () => {
    const t = setup();
    let who = "acct-A";
    (t.deps as any).api.account = async () => who;
    const { runChecks } = t.deps as any;
    (t.deps as any).runChecks = (...args: unknown[]) => {
      who = "acct-B";
      return runChecks(...args);
    };
    await createRunCheck(t.deps).runSome(lab("function"), "/f", ["a"]);
    assert.equal(t.some.length + t.written.length, 0);
  });

  it("does nothing while the whole lab is being checked", async () => {
    const t = setup({ results: [[], [result("a", true)]] });
    const rc = createRunCheck(t.deps);
    const whole = rc.run(lab("function"), "/f");
    await new Promise((r) => setTimeout(r, 20));
    await rc.runSome(lab("function"), "/f", ["a"]);
    assert.equal(t.runs.length, 1);
    assert.equal(t.runs[0]!.signal!.aborted, false);
    await rc.run(lab("function"), "/f"); // ends the first one
    await whole;
  });

  it("works while the last whole run is still being sent", async () => {
    const t = setup({ results: [[result("a", false)], [result("a", true)]] });
    let arrive!: () => void;
    const sent = new Promise<void>((r) => (arrive = r));
    const { attempts } = t.deps as any;
    const { add } = attempts;
    attempts.add = async (...args: unknown[]) => {
      const made = await add(...args);
      await sent;
      return made;
    };
    const rc = createRunCheck(t.deps);
    const whole = rc.run(lab("function"), "/f");
    await new Promise((r) => setTimeout(r, 20));
    await rc.runSome(lab("function"), "/f", ["a"]);
    assert.equal(t.some.length, 1);
    arrive();
    await whole;
    assert.equal(t.attemptsAdded.length, 1);
  });

  it("says why when it cannot run, with the way on", async () => {
    const t = setup();
    (t.deps as any).nodePath = async () => {
      throw new RunStopped("Install Node.js first.", {
        label: "Get Node.js",
        url: "https://nodejs.org",
      });
    };
    await createRunCheck(t.deps).runSome(lab("function"), "/f", ["a"]);
    assert.match(
      t.written.join("\n"),
      /Install Node\.js first\.[^]*Get Node\.js: https:\/\/nodejs\.org/,
    );
  });

  it("a check the lab no longer has makes no try: it says to press Run", async () => {
    const t = setup();
    await createRunCheck(t.deps).runSome(lab("function"), "/f", ["gone"]);
    assert.match(t.written.join("\n"), /have changed\. Press Run/);
    assert.equal(t.runs.length + t.attemptsAdded.length, 0);
  });
});

describe("run & check", () => {
  it("keeps what the learner's program printed, for a node lab", async () => {
    for (const kind of ["node", "function"] as const) {
      const t = setup({ kind });
      const rc = createRunCheck(t.deps);
      let last: RunState | undefined;
      rc.onState((e: { state: RunState }) => (last = e.state));
      await rc.run(lab(kind), "/f");
      assert.equal(last?.phase, "finished");
      assert.equal(
        (last as { printed?: string }).printed,
        kind === "node" ? "Hello from my server" : undefined,
      );
    }
  });

  it("the Testing list has the results before the site has answered", async () => {
    const t = setup({ results: [[result("a", true)]] });
    let listed = 0;
    const { api } = t.deps as any;
    const { post } = api;
    api.post = async (...args: unknown[]) => {
      listed = t.whole.length;
      return post(...args);
    };
    await createRunCheck(t.deps).run(lab("function"), "/f");
    assert.equal(t.whole.length, 1);
    if (t.posts.length) assert.equal(listed, 1);
  });

  it("saves dirty lab files before running", async () => {
    const t = setup();
    await createRunCheck(t.deps).run(lab("function"), "/f");
    assert.ok(t.calls.indexOf("save") < t.calls.indexOf("checks"));
  });

  it("a second run cancels the first and only one attempt is added", async () => {
    // First run never answers until aborted; second returns one result.
    const t = setup({ results: [[], [result("a", true)]] });
    const rc = createRunCheck(t.deps);
    const first = rc.run(lab("function"), "/f");
    await new Promise((r) => setTimeout(r, 20));
    await rc.run(lab("function"), "/f");
    await first;
    assert.equal(t.runs[0]!.signal!.aborted, true);
    assert.equal(t.attemptsAdded.length, 1);
  });

  it("the learner's own server is stopped right before the program starts, for node labs only", async () => {
    const n = setup({ kind: "node" });
    (n.deps as { beforeProgram?: () => void }).beforeProgram = () =>
      void n.calls.push("before");
    await createRunCheck(n.deps).run(lab("node"), "/f");
    assert.deepEqual(
      n.calls.filter((c) => c === "before" || c === "program"),
      ["before", "program"],
    );
    const f = setup();
    (f.deps as { beforeProgram?: () => void }).beforeProgram = () =>
      void f.calls.push("before");
    await createRunCheck(f.deps).run(lab("function"), "/f");
    assert.equal(f.calls.includes("before"), false);
  });

  it("node labs run the program for 1500 ms with PORT, beside the checks; function labs skip it", async () => {
    const n = setup({ kind: "node" });
    await createRunCheck(n.deps).run(lab("node"), "/f");
    assert.deepEqual(
      n.calls.filter((c) => c === "program" || c === "checks"),
      ["program", "checks"],
    );
    assert.equal(n.programs[0].waitMs, 1500);
    assert.equal(n.programs[0].port, 4567);
    assert.equal(n.programs[0].entry, "main.js");
    const f = setup();
    await createRunCheck(f.deps).run(lab("function"), "/f");
    assert.equal(f.programs.length, 0);
  });

  it("with the checks saved here, nothing is fetched before they run", async () => {
    const t = setup();
    const asked: string[] = [];
    const { get } = (t.deps as any).api;
    (t.deps as any).api.get = async (s: string, path: string) => {
      asked.push(path);
      return get(s, path);
    };
    await createRunCheck(t.deps).run(lab("function"), "/f");
    assert.deepEqual(asked, []);
    // Checks saved for another version of the lab are not the ones to run.
    await createRunCheck(t.deps).run(
      { ...lab("function"), versionId: crypto.randomUUID() },
      "/f",
    );
    assert.deepEqual(asked, [`/coding-assignments/${ID}`]);
  });

  it("a lab saved during a quick check is read again at Run, so its hints come back", async () => {
    const t = setup();
    const asked: string[] = [];
    const { api, suites } = t.deps as any;
    api.get = async (_s: string, path: string) => {
      asked.push(path);
      throw new ApiError(0, "offline");
    };
    suites.read = async () => ({ ...suiteOf("function"), quickCheck: true });
    await createRunCheck(t.deps).run(lab("function"), "/f");
    assert.deepEqual(asked, [`/coding-assignments/${ID}`]);
    // Offline the saved copy still runs.
    assert.equal(t.attemptsAdded.length, 1);
  });

  it("the results show before the site has answered, and a pass is not called passed yet", async () => {
    const t = setup();
    const rc = createRunCheck(t.deps);
    const seen: RunState[] = [];
    rc.onState((e) => seen.push(e.state));
    let release!: () => void;
    (t.deps as any).outbox.flush = () =>
      new Promise<void>((r) => (release = r));
    const running = rc.run(lab("function"), "/f");
    while (!release) await new Promise((r) => setTimeout(r, 5));
    const early = seen.at(-1)!;
    assert.ok(early.phase === "finished" && early.status === "checking");
    assert.equal(early.report.results.length, 1);
    assert.ok(!t.bar.text.includes("passed"));
    release();
    await running;
  });

  it("a slow program does not hold back the results or the sending", async () => {
    const t = setup({ kind: "node", stillQueued: true });
    let end!: (printed: string) => void;
    (t.deps as any).terminal.runProgram = () =>
      new Promise<string>((r) => (end = r));
    const rc = createRunCheck(t.deps);
    let last: RunState | undefined;
    rc.onState((e) => (last = e.state));
    const running = rc.run(lab("node"), "/f");
    while (!t.flushes()) await new Promise((r) => setTimeout(r, 5));
    assert.equal(last?.phase, "finished");
    assert.equal((last as any).printed, undefined);
    // The site's word shows as soon as it is there.
    while ((last as any).status === "checking")
      await new Promise((r) => setTimeout(r, 5));
    assert.equal((last as any).status, "waiting");
    // The list stands under what the program prints, so it is not written yet.
    assert.ok(!t.written.some((l) => l.includes("1 of 1")));
    end("Hello");
    await running;
    assert.equal((last as any).printed, "Hello");
    assert.ok(t.written.some((l) => l.includes("1 of 1")));
  });

  it("a verdict that comes while the program still runs is what stays on show", async () => {
    const t = setup({ kind: "node" });
    let end!: (printed: string) => void;
    (t.deps as any).terminal.runProgram = () =>
      new Promise<string>((r) => (end = r));
    const rc = createRunCheck(t.deps);
    const seen: RunState[] = [];
    rc.onState((e) => seen.push(e.state));
    const running = rc.run(lab("node"), "/f");
    while (t.attemptsAdded[0]?.status !== "checking")
      await new Promise((r) => setTimeout(r, 5));
    await new Promise((r) => setTimeout(r, 20));
    const id = t.attemptsAdded[0]!.attemptId!;
    await rc.answer(keyOf(ID), id, confirmedOf(id) as never);
    end("Hello");
    await running;
    assert.equal((seen.at(-1) as any).status, "confirmed");
    assert.ok(!t.bar.text.includes("Checking"));
  });

  it("shows the results at once, but sends nothing before it knows the site has no newer code", async () => {
    let tell!: (found: string) => void;
    const found = new Promise<string>((r) => (tell = r));
    const t = setup({ compare: () => found });
    const rc = createRunCheck(t.deps);
    const shown = new Promise<void>((r) =>
      rc.onState(({ state }) => state.phase === "finished" && r()),
    );
    const running = rc.run(lab("function"), "/f");
    await shown;
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual([t.queued.length, t.flushes()], [0, 0]);
    tell("none");
    assert.equal(await running, undefined);
    assert.equal(t.queued.length, 1);
  });

  it("a site that cannot be reached to compare does not hold the try back", async () => {
    for (const found of ["offline", "signed-out", "failed", "pushed"]) {
      const t = setup({ compare: async () => found });
      assert.equal(
        await createRunCheck(t.deps).run(lab("function"), "/f"),
        undefined,
      );
      assert.equal(t.queued.length, 1, found);
    }
  });

  it("older code than the site's is never sent, now or later, and the run says why", async () => {
    let pulls = 0;
    const cases = [
      [
        "again",
        async () => {
          await new Promise((r) => setTimeout(r, 20)); // after the files were read
          pulls++;
          return "pulled";
        },
      ],
      ["blocked", async () => "blocked"],
      ["error", async () => Promise.reject(new Error("EPERM"))],
    ] as const;
    for (const [held, compare] of cases) {
      const t = setup({ compare, pulls: () => pulls });
      const rc = createRunCheck(t.deps);
      assert.equal(await rc.run(lab("function"), "/f"), held);
      await rc.rebuild(keyOf(ID));
      await rc.flush();
      assert.equal(t.queued.length, 0, held);
      assert.equal(t.attemptsAdded[0]!.status, "not-checked");
    }
  });

  it("word of a verdict that comes while the try is being sent is not fetched: the send's answer has it", async () => {
    for (const answered of [true, false]) {
      const t = setup({
        get: async () => confirmedOf(t.attemptsAdded[0]!.attemptId!),
      });
      const rc = createRunCheck(t.deps);
      (t.deps as any).outbox.flush = async () => {
        const id = t.attemptsAdded[0]!.attemptId!;
        await rc.checked(SITE, ID, id);
        if (answered) await rc.answer(keyOf(ID), id, confirmedOf(id));
      };
      await rc.run(lab("function"), "/f");
      assert.equal(t.gets.length, answered ? 0 : 1);
      assert.equal(t.attemptsAdded[0]!.status, "confirmed");
    }
  });

  it("run-check no longer posts to /submissions", async () => {
    const t = setup();
    await createRunCheck(t.deps).run(lab("function"), "/f");
    assert.deepEqual(t.posts, []);
  });

  it("an attempt is sealed and queued, then sent", async () => {
    const t = setup();
    const rc = createRunCheck(t.deps);
    const states: RunState[] = [];
    rc.onState((e) => states.push(e.state));
    await rc.run(lab("function"), "/f");
    assert.equal(t.queued.length, 1);
    const plain = open(t.queued[0]!.envelope);
    assert.deepEqual(attemptPlainSchema.safeParse(plain).error, undefined);
    assert.equal(plain.attemptId, t.queued[0]!.attemptId);
    assert.equal(plain.assignmentId, ID);
    assert.equal(plain.versionId, VERSION);
    assert.equal(plain.suiteHash, "sh");
    assert.deepEqual(plain.results, [{ id: "a", passed: true, ms: 3 }]);
    assert.equal(plain.durationMs, 9);
    assert.equal(plain.nodeVersion, process.version);
    assert.equal(t.flushes(), 1);
    assert.equal(t.attemptsAdded[0]!.attemptId, plain.attemptId);
    // Sent: the status is "checking", not waiting.
    const last = states.at(-1)!;
    assert.ok(last.phase === "finished" && last.status === "checking");
  });

  it("offline, the attempt stays queued and waits; the run still shows its results", async () => {
    const t = setup({ stillQueued: true });
    const rc = createRunCheck(t.deps);
    const states: RunState[] = [];
    rc.onState((e) => states.push(e.state));
    await rc.run(lab("function"), "/f");
    const last = states.at(-1)!;
    assert.ok(last.phase === "finished" && last.status === "waiting");
    assert.ok(t.written.some((l) => l.includes("1 of 1")));
  });

  it("with no sealing key the attempt waits unsealed in memory, and is sealed on the next flush", async () => {
    const t = setup({ key: false });
    const rc = createRunCheck(t.deps);
    const states: RunState[] = [];
    rc.onState((e) => states.push(e.state));
    await rc.run(lab("function"), "/f");
    assert.equal(t.queued.length, 0);
    assert.equal(await rc.pending(), 1);
    const last = states.at(-1)!;
    assert.ok(last.phase === "finished" && last.status === "waiting");
    // Same run-check, key now available.
    (t.deps as any).sealingKey = async () => KEY;
    await rc.flush();
    assert.equal(t.queued.length, 1);
    assert.equal(await rc.pending(), 0);
  });

  it("a failed node -v is not kept: the next run asks again, a good answer is asked once", async () => {
    const t = setup({
      results: [[result("a", true)], [result("a", true)], [result("a", true)]],
    });
    const asked: string[] = [];
    let fail = true;
    (t.deps as any).nodeVersion = async (node: string) => {
      asked.push(node);
      if (fail) throw new Error("no node");
      return "v22.1.0\n";
    };
    const rc = createRunCheck(t.deps);
    await rc.run(lab("function"), "/f");
    fail = false;
    await rc.run(lab("function"), "/f");
    await rc.run(lab("function"), "/f");
    assert.equal(asked.length, 2);
    assert.deepEqual(
      t.queued.map((q) => open(q.envelope).nodeVersion),
      ["", "v22.1.0", "v22.1.0"],
    );
  });

  it("each Node.js used is asked for its own version", async () => {
    const t = setup({ results: [[result("a", true)], [result("a", true)]] });
    let node = "node";
    (t.deps as any).nodePath = async () => node;
    (t.deps as any).nodeVersion = async (n: string) =>
      n === "node" ? "v20.0.0" : "v24.0.0";
    const rc = createRunCheck(t.deps);
    await rc.run(lab("function"), "/f");
    node = "/vs/code";
    await rc.run(lab("function"), "/f");
    assert.deepEqual(
      t.queued.map((q) => open(q.envelope).nodeVersion),
      ["v20.0.0", "v24.0.0"],
    );
  });

  it("uuidv7 makes a version 7 uuid that the contract accepts and that sorts by time", () => {
    const a = uuidv7(1_700_000_000_000);
    const b = uuidv7(1_700_000_001_000);
    assert.match(a, /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-/);
    assert.ok(a < b);
    assert.equal(attemptPlainSchema.shape.attemptId.safeParse(a).success, true);
  });

  it("a lab without a downloaded suite writes NOT_DOWNLOADED to the terminal", async () => {
    const t = setup({ suite: false });
    await createRunCheck(t.deps).run(lab("function"), "/f");
    assert.ok(t.written.includes(NOT_DOWNLOADED));
    assert.equal(t.attemptsAdded.length, 0);
  });

  it("the status bar says ProCodrr is checking, for a fail and for a pass", async () => {
    const bad = [result("a", false), result("b", false), result("c", true)];
    const good = Array.from({ length: 8 }, (_, i) => result(`t${i}`, true));
    const t = setup({ results: [bad, good] });
    const rc = createRunCheck(t.deps);
    await rc.run(lab("function"), "/f");
    assert.equal(t.bar.text, "$(sync~spin) Checking on ProCodrr");
    await rc.run(lab("function"), "/f");
    assert.equal(t.bar.text, "$(sync~spin) Checking on ProCodrr");
  });

  it("the run's text is not overwritten by the result it reports", async () => {
    const t = setup();
    await createRunCheck(t.deps).run(lab("function"), "/f");
    assert.equal(t.bar.text, "$(sync~spin) Checking on ProCodrr");
  });
});

const phases = (rc: ReturnType<typeof createRunCheck>) => {
  const seen: Array<[string, string]> = [];
  rc.onState((e) => seen.push([e.labKey, e.state.phase]));
  return seen;
};
const keyOf = (id: string) => `${SITE}|${id}`;

describe("every way a run ends leaves the strip and status bar usable", () => {
  it("a run replaced by a run of another lab ends idle, and the other lab is not touched", async () => {
    const t = setup({ results: [[], [result("a", true)]] });
    const rc = createRunCheck(t.deps);
    const seen = phases(rc);
    const first = rc.run(lab("function"), "/f");
    await new Promise((r) => setTimeout(r, 20));
    await rc.run(lab("function", OTHER), "/g");
    await first;
    const ofFirst = seen.filter(([k]) => k === keyOf(ID)).map(([, p]) => p);
    assert.equal(ofFirst.at(-1), "idle");
    assert.equal(
      seen.filter(([k]) => k === keyOf(OTHER)).at(-1)![1],
      "finished",
    );
  });

  it("a lab does not keep saying Checking when its second run is replaced at once", async () => {
    const t = setup({ results: [[], [result("a", true)]] });
    const rc = createRunCheck(t.deps);
    const seen = phases(rc);
    const first = rc.run(lab("function"), "/f");
    await new Promise((r) => setTimeout(r, 20));
    const second = rc.run(lab("function"), "/f");
    const other = rc.run(lab("function", OTHER), "/g");
    await Promise.all([first, second, other]);
    const ofFirst = seen.filter(([k]) => k === keyOf(ID)).map(([, p]) => p);
    assert.equal(ofFirst.at(-1), "idle");
  });

  it("a run that cannot read the files leaves the last result on show", async () => {
    const t = setup({ results: [[result("a", true)]] });
    const rc = createRunCheck(t.deps);
    const seen = phases(rc);
    await rc.run(lab("function"), "/f");
    (t.deps as any).readFiles = async () => {
      throw new Error("too big");
    };
    await assert.rejects(rc.run(lab("function"), "/f"));
    assert.deepEqual(seen.map(([, p]) => p).slice(-2), ["running", "finished"]);
  });

  it("a run replaced by a newer run of the same lab does not end the newer run's state", async () => {
    const t = setup({ results: [[], [result("a", true)]] });
    const rc = createRunCheck(t.deps);
    const seen = phases(rc);
    const first = rc.run(lab("function"), "/f");
    await new Promise((r) => setTimeout(r, 20));
    await rc.run(lab("function"), "/f");
    await first;
    assert.equal(seen.at(-1)![1], "finished");
  });

  it("a run replaced while Node is being found leaves no terminal text and ends idle", async () => {
    const releases: Array<() => void> = [];
    const t = setup({
      nodePath: () =>
        new Promise((r) => {
          releases.push(() => r("node"));
        }),
    });
    const rc = createRunCheck(t.deps);
    const seen = phases(rc);
    const first = rc.run(lab("function"), "/f");
    await new Promise((r) => setTimeout(r, 20));
    const second = rc.run(lab("function", OTHER), "/g");
    await new Promise((r) => setTimeout(r, 20));
    releases.forEach((r) => r());
    await Promise.all([first, second]);
    assert.deepEqual(
      seen.filter(([k]) => k === keyOf(ID)).map(([, phase]) => phase),
      ["running", "idle"],
    );
    assert.equal(t.calls.filter((c) => c === "clear").length, 1);
  });

  it("Ctrl+C stops the run: the lab ends idle and the status bar is hidden", async () => {
    const t = setup({ results: [[]] });
    const rc = createRunCheck(t.deps);
    const seen = phases(rc);
    const run = rc.run(lab("function"), "/f");
    await new Promise((r) => setTimeout(r, 20));
    t.interrupts.forEach((l) => l());
    await run;
    assert.equal(seen.at(-1)![1], "idle");
    assert.deepEqual(t.calls.slice(-2), ["hide", "dropPage"]);
    assert.equal(t.attemptsAdded.length, 0);
  });

  it("no downloaded suite: the status bar of the last lab is hidden, nothing is stuck", async () => {
    const t = setup({ suite: false });
    const rc = createRunCheck(t.deps);
    const seen = phases(rc);
    await rc.run(lab("function"), "/f");
    assert.deepEqual(seen, [
      [keyOf(ID), "running"],
      [keyOf(ID), "stopped"],
    ]);
    assert.deepEqual(t.calls.slice(-2), ["hide", "dropPage"]);
  });

  it("no Node: the status bar is hidden and the run is stopped", async () => {
    const t = setup({
      nodePath: async () => {
        throw new Error("Node.js is missing.");
      },
    });
    const rc = createRunCheck(t.deps);
    const seen = phases(rc);
    await rc.run(lab("function"), "/f");
    assert.deepEqual(seen, [
      [keyOf(ID), "running"],
      [keyOf(ID), "stopped"],
    ]);
    assert.ok(t.written.includes("Node.js is missing."));
    assert.deepEqual(t.calls.slice(-2), ["hide", "dropPage"]);
  });

  it("an error thrown after the run began leaves the lab idle and still throws", async () => {
    const t = setup({ addThrows: true });
    const rc = createRunCheck(t.deps);
    const seen = phases(rc);
    await assert.rejects(rc.run(lab("function"), "/f"), {
      message: "disk full",
    });
    assert.equal(seen.at(-1)![1], "idle");
    assert.deepEqual(t.calls.slice(-2), ["hide", "dropPage"]);
  });

  it("a checker that could not run keeps its own words on the bar", async () => {
    const t = setup();
    (t.deps as any).runChecks = async () => ({
      results: [],
      durationMs: 1,
      error: "boom",
    });
    const rc = createRunCheck(t.deps);
    const seen = phases(rc);
    await rc.run(lab("function"), "/f");
    assert.equal(t.bar.text, "$(error) Could not run the checks");
    assert.ok(!t.calls.includes("hide"));
    assert.equal(seen.at(-1)![1], "stopped");
  });

  it("the status bar shows only the lab whose result it holds", async () => {
    const t = setup();
    const rc = createRunCheck(t.deps);
    await rc.run(lab("function"), "/f");
    t.calls.length = 0;
    rc.showStatusFor(keyOf(OTHER));
    rc.showStatusFor(keyOf(ID));
    assert.deepEqual(t.calls, ["hide", "show"]);
  });
});

const NO_NODE =
  "This file is TypeScript. Running it needs Node.js 22.18 or newer (or 23.6 or newer). Install it, then close and reopen VS Code.";
/** What labs-commands.ts throws when neither the learner's Node.js nor VS Code's can run the file. */
const noNode = async (): Promise<string> => {
  const check = await checkNode(
    {
      exec: () => Promise.reject(new Error("ENOENT")),
      inside: { node: "/vs/code", version: "v20.16.0" },
    },
    "main.ts",
  );
  assert.ok(!check.ok);
  throw nodeStopped(check);
};
const BROKEN = async () => ({ results: [], durationMs: 1, error: "boom" });

describe("a run stays in the Lab tab", () => {
  it("a run never shows the terminal by itself", async () => {
    for (const kind of ["function", "node"] as const) {
      const t = setup({ kind });
      await createRunCheck(t.deps).run(lab(kind), "/f");
      assert.equal(t.attemptsAdded.length, 1);
      assert.ok(!t.calls.includes("terminal.show"), kind);
    }
  });

  it("no Node.js: the lab is stopped with the way to get it", async () => {
    const t = setup({ nodePath: noNode });
    const rc = createRunCheck(t.deps);
    const seen = states(rc);
    await rc.run(lab("function"), "/f");
    assert.deepEqual(seen.at(-1), {
      phase: "stopped",
      message: NO_NODE,
      link: { label: "Download Node.js", url: "https://nodejs.org" },
    });
    assert.ok(t.written.includes(NO_NODE));
  });

  it("the checks cannot be read: stopped with the reason", async () => {
    const t = setup({ suite: false });
    const rc = createRunCheck(t.deps);
    const seen = states(rc);
    await rc.run(lab("function"), "/f");
    assert.deepEqual(seen, [
      { phase: "running", done: 0, total: 0 },
      { phase: "stopped", message: NOT_DOWNLOADED },
    ]);
  });

  it("the program does not start: stopped with the checker's error", async () => {
    const t = setup({ kind: "node" });
    (t.deps as any).runChecks = BROKEN;
    const rc = createRunCheck(t.deps);
    const seen = states(rc);
    await rc.run(lab("node"), "/f");
    assert.deepEqual(seen.at(-1), { phase: "stopped", message: "boom" });
    assert.ok(t.written.includes("boom"));
  });

  it("another account signed in meanwhile: no stopped state reaches it", async () => {
    for (const [why, opts, extra] of [
      ["checks", { suite: false }, {}],
      ["node", { nodePath: noNode }, {}],
      ["checker", {}, { runChecks: BROKEN }],
    ] as const) {
      const t = setup(opts);
      let who = "acct-A";
      Object.assign(t.deps as object, extra, {
        saveFiles: async () => void (who = "acct-B"),
      });
      (t.deps as any).api.account = async () => who;
      const rc = createRunCheck(t.deps);
      const seen = states(rc);
      await rc.run(lab("function"), "/f");
      assert.ok(!seen.some((s) => s.phase === "stopped"), why);
    }
  });

  it("why a run stopped leaves the screen when another account signs in", async () => {
    const t = setup({ suite: false });
    let who = "acct-A";
    (t.deps as any).api.account = async () => who;
    const rc = createRunCheck(t.deps);
    const seen = states(rc);
    await rc.run(lab("function"), "/f");
    who = "acct-B";
    await rc.accountChanged(SITE);
    assert.deepEqual(seen.at(-1), { phase: "idle" });
  });

  it("a stop hides the last lab's result from the status bar", async () => {
    const t = setup();
    const rc = createRunCheck(t.deps);
    await rc.run(lab("function"), "/f");
    (t.deps as any).nodePath = noNode;
    const seen = phases(rc);
    await rc.run(lab("function", OTHER), "/g");
    assert.equal(seen.at(-1)![1], "stopped");
    assert.deepEqual(t.calls.slice(-2), ["hide", "dropPage"]);
    t.calls.length = 0;
    rc.showStatusFor(keyOf(ID));
    assert.deepEqual(t.calls, ["hide"]);
  });

  it("a run brings its lab into view when it starts", async () => {
    for (const [opts, first] of [
      [{}, "running"],
      [{ nodePath: noNode }, "stopped"],
    ] as const) {
      const t = setup(opts);
      const rc = createRunCheck(t.deps);
      rc.onState((e) => t.calls.push(e.state.phase));
      await rc.run(lab("function"), "/f");
      assert.deepEqual(t.revealed, [join("/f", "main.js")]);
      assert.ok(t.calls.indexOf("reveal") < t.calls.indexOf(first), first);
    }
  });

  it("a lab that cannot be brought into view is still checked", async () => {
    const t = setup();
    (t.deps as any).reveal = async () => {
      throw new Error("no editor");
    };
    await createRunCheck(t.deps).run(lab("function"), "/f");
    assert.equal(t.attemptsAdded.length, 1);
  });
});

describe("opening and the terminal", () => {
  it("opening a node lab opens its file and not the lab page", async () => {
    const seen: string[] = [];
    const deps = {
      showFile: async (f: string) => void seen.push(`file ${f}`),
      openPage: async () => void seen.push("page"),
    };
    await showLab(deps, "node", "/f/main.js");
    await showLab(deps, "function", "/f/main.js");
    assert.deepEqual(seen, ["file /f/main.js", "file /f/main.js"]);
    await showLab(deps, "react", "/f/App.jsx");
    assert.equal(seen.at(-1), "page");
  });

  it("a run after the terminal was closed uses a new terminal", () => {
    let made = 0;
    const closers: Array<() => void> = [];
    const lazy = createLazyTerminal(() => {
      made++;
      return {
        show() {},
        write() {},
        onClose: (l: () => void) => void closers.push(l),
      } as never;
    });
    lazy.show();
    lazy.show();
    assert.equal(made, 1);
    closers[0]!();
    lazy.show();
    assert.equal(made, 2);
  });

  it("a run right after we closed the terminal ourselves uses a new terminal", () => {
    // A quiz closes its own terminal when it ends; VS Code says so only later.
    let made = 0;
    const disposed: number[] = [];
    const lazy = createLazyTerminal(() => {
      const n = ++made;
      return {
        show() {},
        dispose: () => void disposed.push(n),
        onClose() {},
      } as never;
    });
    lazy.show();
    lazy.dispose();
    assert.deepEqual(disposed, [1]);
    lazy.show();
    assert.equal(made, 2);
  });
});

const answerOf = (
  attemptId: string,
  o: {
    status?: "checking" | "checked" | "error";
    agreed?: boolean | null;
    results?: CheckResult[];
    node?: string | null;
    rerun?: boolean;
    state?: object;
  } = {},
) => {
  const results = o.results ?? [];
  return {
    ...(o.rerun !== undefined && { rerun: o.rerun }),
    submissionId: ID,
    attemptId,
    passed: results.length > 0 && results.every((r) => r.passed),
    passedCount: results.filter((r) => r.passed).length,
    totalCount: results.length,
    firstPass: false,
    check: {
      status: o.status ?? "checked",
      clientPassed: true,
      agreed: o.agreed ?? null,
      serverNodeVersion: o.node === undefined ? "v22.1.0" : o.node,
      results,
    },
    state: o.state ?? {},
  } as never;
};
const settle = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
};
const states = (rc: ReturnType<typeof createRunCheck>) => {
  const seen: RunState[] = [];
  rc.onState((e) => seen.push(e.state));
  return seen;
};

describe("what the server says about hints and the answer", () => {
  const known = {
    attempts: 4,
    failedAttempts: 3,
    passed: false,
    firstPassedAt: null,
    solutionViewed: false,
    solutionAvailable: true,
    bestSolveSeconds: null,
  };
  const run = async (opts: Parameters<typeof setup>[0], author?: string) => {
    const t = setup(opts);
    const rc = createRunCheck(t.deps);
    await rc.run(lab("function"), "/f");
    const id = t.attemptsAdded[0]!.attemptId!;
    t.refreshed.length = 0;
    await rc.answer(
      keyOf(ID),
      id,
      answerOf(id, { agreed: true, state: known }),
      author,
    );
    return t;
  };
  it("keeps the counts under the attempt's author, not the signed-in account", async () => {
    const t = await run({}, "acct-B");
    assert.deepEqual(t.stateWrites, [
      [
        "acct-B",
        keyOf(ID),
        { failedAttempts: 3, passed: false, solutionAvailable: true },
      ],
    ]);
    // B is not who is signed in: nothing of B's is drawn for A.
    assert.deepEqual(t.refreshed, []);
  });
  it("keeps them for the author and redraws for the signed-in account", async () => {
    const t = await run({}, "acct-A");
    assert.equal(t.stateWrites[0]![0], "acct-A");
    assert.ok(t.refreshed.includes(keyOf(ID)));
  });
  it("with no author named, whose counts they are is unknown: none are kept", async () => {
    const t = await run({});
    assert.deepEqual(t.stateWrites, []);
  });
  it("an answer for an attempt with no record redraws only for its own account", async () => {
    const t = setup();
    const rc = createRunCheck(t.deps);
    const reply = answerOf("gone", { agreed: true, state: known });
    await rc.answer(keyOf(ID), "gone", reply, "acct-B");
    assert.deepEqual(t.refreshed, []);
    await rc.answer(keyOf(ID), "gone", reply, "acct-A");
    assert.deepEqual(t.refreshed, [keyOf(ID)]);
  });
  it("an answer that opens a hint fetches the hints once, then redraws", async () => {
    const t = setup();
    const deps = t.deps as any;
    let stored: LabSuite = {
      ...suiteOf("function"),
      hints: [{ id: "h1", body: "placeholder", unlockAfterFailedSubmits: 3 }],
      hintsAt: { failedAttempts: 0, passed: false },
    };
    deps.suites.read = async () => stored;
    deps.suites.write = async (_k: string, s: LabSuite) => void (stored = s);
    const asked: string[] = [];
    deps.api.get = async (_s: string, path: string) => {
      asked.push(path);
      return { hints: [{ ...stored.hints[0]!, body: "Use +" }] };
    };
    const rc = createRunCheck(t.deps);
    const reply = answerOf("gone", { agreed: false, state: known });
    await rc.answer(keyOf(ID), "gone", reply, "acct-A");
    await rc.answer(keyOf(ID), "gone", reply, "acct-A");
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(asked, [`/coding-assignments/${ID}/hints`]);
    assert.equal(stored.hints[0]!.body, "Use +");
    assert.equal(t.refreshed.length, 3);
  });
  it("nobody signed in: nothing is stored", async () => {
    const t = await run({ author: null });
    assert.deepEqual(t.stateWrites, []);
  });
});

describe("the server's verdict", () => {
  it("a local pass shows passed on your computer and checking, not a green mark", async () => {
    const t = setup();
    const rc = createRunCheck(t.deps);
    const seen = states(rc);
    await rc.run(lab("function"), "/f");
    assert.ok(
      t.written.includes("Passed on your computer. ProCodrr is checking…"),
    );
    assert.deepEqual(t.reports, []);
    assert.ok(t.cleared() >= 1);
    assert.equal(t.bar.text, "$(sync~spin) Checking on ProCodrr");
    const last = seen.at(-1)!;
    assert.ok(last.phase === "finished" && last.status === "checking");
  });

  it("a local fail that ProCodrr is checking says only that it is checking", async () => {
    const t = setup({ results: [[result("a", false)]] });
    await createRunCheck(t.deps).run(lab("function"), "/f");
    assert.ok(t.written.includes("ProCodrr is checking…"));
    assert.deepEqual(t.reports, [[0, 1]]);
  });

  it("offline, a fail keeps its failing count and the waiting text", async () => {
    const t = setup({ stillQueued: true, results: [[result("a", false)]] });
    await createRunCheck(t.deps).run(lab("function"), "/f");
    assert.equal(t.bar.text, "$(error) 1 check failing");
    assert.ok(
      t.written.includes(
        "Waiting to send. It is sent when you are back online.",
      ),
    );
    assert.ok(!t.written.some((l) => l.includes("kept on this computer")));
  });

  it("a confirmed pass turns green", async () => {
    const t = setup();
    const rc = createRunCheck(t.deps);
    const seen = states(rc);
    await rc.run(lab("function"), "/f");
    const id = t.attemptsAdded[0]!.attemptId!;
    await rc.answer(
      keyOf(ID),
      id,
      answerOf(id, {
        agreed: true,
        rerun: true,
        results: [result("a", true)],
      }),
    );
    assert.ok(t.written.includes("Confirmed by ProCodrr"));
    assert.deepEqual(t.reports.at(-1), [1, 1]);
    assert.equal(t.bar.text, "$(pass-filled) Passed");
    const last = seen.at(-1)!;
    assert.ok(last.phase === "finished" && last.status === "confirmed");
    assert.equal(t.attemptsAdded[0]!.status, "confirmed");
  });

  it("a different result turns the lab back to not done and prints the server's failing checks", async () => {
    const t = setup({ results: [[result("a", true), result("b", true)]] });
    const rc = createRunCheck(t.deps);
    const seen = states(rc);
    await rc.run(lab("function"), "/f");
    const id = t.attemptsAdded[0]!.attemptId!;
    const before = t.cleared();
    t.written.length = 0;
    await rc.answer(
      keyOf(ID),
      id,
      answerOf(id, {
        agreed: false,
        results: [
          result("a", true),
          { ...result("b", false), message: "server says no" },
        ],
      }),
    );
    assert.equal(t.written[0], "ProCodrr got a different result");
    const text = t.written.join("\n").replace(/\u001b\[[0-9;]*m/g, "");
    assert.match(text, /1 of 2 checks passed/);
    assert.match(text, /✗ b/);
    assert.match(text, /server says no/);
    assert.ok(t.cleared() > before);
    assert.deepEqual(t.reports.at(-1), [1, 2]);
    assert.equal(t.bar.text, "$(error) 1 check failing");
    const last = seen.at(-1)!;
    assert.ok(last.phase === "finished" && last.status === "different");
  });

  it("a Node major mismatch adds the Node line, a matching major does not", async () => {
    for (const [server, expected] of [
      ["v20.9.0", true],
      ["v22.9.0", false],
    ] as const) {
      const t = setup({ results: [[result("a", true)]] });
      (t.deps as any).nodeVersion = async () => "v22.1.0\n";
      const rc = createRunCheck(t.deps);
      await rc.run(lab("function"), "/f");
      const id = t.attemptsAdded[0]!.attemptId!;
      await rc.answer(
        keyOf(ID),
        id,
        answerOf(id, {
          agreed: false,
          node: server,
          results: [result("a", false)],
        }),
      );
      assert.equal(
        t.written.includes(
          `Node.js v22.1.0 on your computer gave a different result from ProCodrr's (${server}).`,
        ),
        expected,
      );
    }
  });

  it("a server error shows that ProCodrr could not check", async () => {
    const t = setup();
    const rc = createRunCheck(t.deps);
    await rc.run(lab("function"), "/f");
    const id = t.attemptsAdded[0]!.attemptId!;
    await rc.answer(keyOf(ID), id, answerOf(id, { status: "error" }));
    assert.ok(
      t.written.includes("ProCodrr could not check this try. Press Run again."),
    );
  });

  it("a coding.checked event for this lab fetches its attempt", async () => {
    let answer: unknown;
    const t = setup({ get: async () => answer });
    const rc = createRunCheck(t.deps);
    await rc.run(lab("function"), "/f");
    const id = t.attemptsAdded[0]!.attemptId!;
    answer = answerOf(id, { agreed: true, results: [result("a", true)] });
    await rc.checked(SITE, ID, id);
    assert.deepEqual(t.gets, [`/coding-assignments/${ID}/attempts/${id}`]);
    assert.equal(t.attemptsAdded[0]!.status, "confirmed");
    // One whose verdict is in, or that this computer never made, is not asked about.
    await rc.checked(SITE, ID, id);
    await rc.checked(SITE, ID, crypto.randomUUID());
    await rc.checked(SITE, ID, null);
    assert.equal(t.gets.length, 1);
  });

  it("a verdict with no run in memory (after a reload) is stored and redraws the strip", async () => {
    const t = setup();
    await createRunCheck(t.deps).run(lab("function"), "/f");
    const id = t.attemptsAdded[0]!.attemptId!;
    t.refreshed.length = 0;
    // A new window: the same files on disk, nothing in memory.
    const later = createRunCheck({
      ...(t.deps as object),
      api: {
        account: async () => "acct-A",
        get: async () =>
          answerOf(id, { agreed: true, results: [result("a", true)] }),
      },
    } as never);
    await later.checked(SITE, ID, id);
    assert.equal(t.attemptsAdded[0]!.status, "confirmed");
    assert.deepEqual(t.refreshed, [keyOf(ID)]);
  });

  it("an answer or a refusal says whether a local record took it", async () => {
    const t = setup();
    const rc = createRunCheck(t.deps);
    await rc.run(lab("function"), "/f");
    const id = t.attemptsAdded[0]!.attemptId!;
    const gone = "99999999-9999-4999-8999-999999999999";
    assert.equal(await rc.answer(keyOf(ID), id, confirmedOf(id)), true);
    assert.equal(await rc.answer(keyOf(ID), gone, confirmedOf(gone)), false);
    assert.equal(await rc.setStatus(keyOf(ID), id, "not-checked"), true);
    assert.equal(await rc.setStatus(keyOf(ID), gone, "not-checked"), false);
  });

  it("a late still-checking answer does not take back a verdict", async () => {
    const t = setup();
    const rc = createRunCheck(t.deps);
    await rc.run(lab("function"), "/f");
    const id = t.attemptsAdded[0]!.attemptId!;
    await rc.answer(
      keyOf(ID),
      id,
      answerOf(id, { agreed: false, results: [result("a", false)] }),
    );
    await rc.answer(keyOf(ID), id, answerOf(id, { status: "checking" }));
    assert.equal(t.attemptsAdded[0]!.status, "different");
    assert.equal(t.timers.length, 1); // only the poll the run started
  });

  it("an agreed fail is shown as a fail, never as confirmed", async () => {
    const t = setup({ results: [[result("a", false)]] });
    const rc = createRunCheck(t.deps);
    await rc.run(lab("function"), "/f");
    const id = t.attemptsAdded[0]!.attemptId!;
    await rc.answer(
      keyOf(ID),
      id,
      answerOf(id, { agreed: true, results: [result("a", false)] }),
    );
    assert.ok(!t.written.some((l) => l.includes("Confirmed by")));
    assert.equal(t.bar.text, "$(error) 1 check failing");
    assert.deepEqual(t.reports.at(-1), [0, 1]);
  });

  it("without the stream it polls every 10 s for 2 min, then leaves it checking", async () => {
    const t = setup({ get: async () => answerOf("x", { status: "checking" }) });
    const rc = createRunCheck(t.deps);
    await rc.run(lab("function"), "/f");
    assert.equal(t.timers.length, 1);
    for (let i = 0; i < 12; i++) {
      const [tick] = t.timers.splice(0);
      assert.ok(tick, `tick ${i + 1} is scheduled`);
      tick();
      await settle();
    }
    assert.equal(t.gets.length, 12);
    assert.equal(t.timers.length, 0);
    assert.deepEqual(t.timerMs, Array(12).fill(10_000));
    assert.equal(t.attemptsAdded[0]!.status, "checking");
  });

  it("asking again after the poll gave up (a dropped stream, a reload) fetches the verdict", async () => {
    let answer: unknown = answerOf("x", { status: "checking" });
    const t = setup({ get: async () => answer });
    const rc = createRunCheck(t.deps);
    await rc.run(lab("function"), "/f");
    const id = t.attemptsAdded[0]!.attemptId!;
    for (let i = 0; i < 12; i++) {
      t.timers.splice(0)[0]!();
      await settle();
    }
    assert.equal(t.timers.length, 0);
    assert.equal(t.attemptsAdded[0]!.status, "checking");
    answer = answerOf(id, { agreed: true, results: [result("a", true)] });
    await rc.reask(keyOf(ID));
    assert.equal(t.attemptsAdded[0]!.status, "confirmed");
  });

  it("a poll stops as soon as the verdict is in", async () => {
    let answer: unknown;
    const t = setup({ get: async () => answer });
    const rc = createRunCheck(t.deps);
    await rc.run(lab("function"), "/f");
    const id = t.attemptsAdded[0]!.attemptId!;
    answer = answerOf(id, { agreed: true, results: [result("a", true)] });
    t.timers.shift()!();
    await settle();
    assert.equal(t.gets.length, 1);
    assert.equal(t.timers.length, 0);
  });

  it("with the stream live it does not ask", async () => {
    const t = setup({ streamLive: true });
    const rc = createRunCheck(t.deps);
    await rc.run(lab("function"), "/f");
    t.timers.shift()!();
    await settle();
    assert.deepEqual(t.gets, []);
  });
});

const confirmedOf = (id: string) =>
  answerOf(id, { agreed: true, results: [result("a", true)] });

describe("who made an attempt, and what its answer is called", () => {
  it("an attempt is queued under the account that made it, even if another signs in before it is sealed", async () => {
    const t = setup({ key: false, author: "acct-A" });
    const rc = createRunCheck(t.deps);
    await rc.run(lab("function"), "/f");
    // Another learner signs in on this computer before the key arrives.
    (t.deps as any).api.account = async () => "acct-B";
    (t.deps as any).sealingKey = async () => KEY;
    await rc.flush();
    assert.deepEqual(
      t.queued.map((q) => q.author),
      ["acct-A"],
    );
  });

  it("an attempt made with nobody signed in is never queued: it is not checked", async () => {
    const t = setup({ author: null });
    const rc = createRunCheck(t.deps);
    const seen = states(rc);
    await rc.run(lab("function"), "/f");
    assert.deepEqual(t.queued, []);
    assert.equal(await rc.pending(), 0);
    const last = seen.at(-1)!;
    assert.ok(last.phase === "finished" && last.status === "not-checked");
  });

  it("an attempt made by account A is never sent with account B's token, and goes out once A is back", async () => {
    const root = await mkdtemp(join(tmpdir(), "pc-run-"));
    try {
      const t = setup({ author: "acct-A" });
      const who = { current: "acct-A", online: false };
      const clock = { t: 1_000_000 };
      const delivered: Array<{ as: string; id: string }> = [];
      let tried = 0;
      const outbox = createOutbox({
        root,
        now: () => clock.t,
        api: {
          account: async () => who.current,
          // Like api.post with an account: another account's token sends nothing.
          post: async (
            _s: string,
            _p: string,
            _schema: unknown,
            body: any,
            account?: string,
          ) => {
            tried++;
            if (account !== undefined && account !== who.current)
              throw new WrongAccountError(SITE);
            if (!who.online) throw new ApiError(0, "offline");
            delivered.push({ as: who.current, id: body.envelope.ct });
            return answerOf("x", { status: "checking" });
          },
        } as never,
        // Like the app: the answer is written into the attempt's record.
        onAnswer: async () => void (t.attemptsAdded[0]!.status = "checking"),
        onRefused: async () => {},
      });
      (t.deps as any).outbox = outbox;
      const rc = createRunCheck(t.deps);
      await rc.run(lab("function"), "/f"); // offline: queued
      assert.equal(await rc.pending(), 1);
      assert.equal(tried, 1);
      who.current = "acct-B";
      who.online = true;
      clock.t += 3_600_000; // past the retry wait: the send is due, and B's token refuses it
      await rc.flush();
      assert.equal(tried, 2);
      assert.equal(delivered.length, 0);
      assert.equal(await rc.pending(), 1);
      who.current = "acct-A";
      await rc.flush();
      assert.deepEqual(
        delivered.map((d) => d.as),
        ["acct-A"],
      );
      assert.equal(await rc.pending(), 0);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("when another account signs in, the old account's result leaves the strip, the list and the status bar", async () => {
    const t = setup({ author: "acct-A" });
    const who = { current: "acct-A" };
    (t.deps as any).api.account = async () => who.current;
    const rc = createRunCheck(t.deps);
    const seen = states(rc);
    await rc.run(lab("function"), "/f");
    assert.equal(seen.at(-1)!.phase, "finished");
    await rc.accountChanged(SITE); // same account: nothing moves
    assert.equal(seen.at(-1)!.phase, "finished");
    t.calls.length = 0;
    who.current = "acct-B"; // A signed out and B signed in, no reload
    await rc.accountChanged(SITE);
    assert.deepEqual(seen.at(-1), { phase: "idle" });
    assert.equal(t.calls.at(-1), "hide");
    // A's answer arriving late shows nothing for B.
    const id = t.attemptsAdded[0]!.attemptId!;
    const before = seen.length;
    await rc.answer(
      keyOf(ID),
      id,
      answerOf(id, { status: "confirmed" } as never),
    );
    assert.equal(seen.length, before);
  });

  it("the server's results are named from the lab's suite; a test it does not know stays hidden", async () => {
    const t = setup({ results: [[result("a", true), result("b", true)]] });
    (t.deps as any).suites.read = async () => ({
      ...suiteOf("function"),
      tests: {
        format: "cases",
        cases: [
          { id: "a", name: "first", hidden: false },
          { id: "b", name: "second", hidden: true },
        ],
      },
    });
    const rc = createRunCheck(t.deps);
    await rc.run(lab("function"), "/f");
    const id = t.attemptsAdded[0]!.attemptId!;
    await rc.answer(
      keyOf(ID),
      id,
      answerOf(id, {
        agreed: false,
        results: [result("a", true), result("b", false), result("zzz", false)],
      }),
    );
    assert.deepEqual(
      t.attemptsAdded[0]!.server!.results.map((r) => [r.name, r.hidden]),
      [
        ["first", false],
        ["second", true],
        ["zzz", true],
      ],
    );
  });
});

describe("sealing and sending", () => {
  it("two flushes at once seal and queue an attempt once", async () => {
    const t = setup({ key: false });
    const rc = createRunCheck(t.deps);
    await rc.run(lab("function"), "/f");
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    (t.deps as any).sealingKey = async () => {
      await gate;
      return KEY;
    };
    const both = Promise.all([rc.flush(), rc.flush()]);
    await settle();
    release();
    await both;
    assert.equal(t.queued.length, 1);
    assert.equal(await rc.pending(), 0);
  });

  it("a flush that failed leaves the attempt to be sealed by the next one", async () => {
    const t = setup({ key: false });
    const rc = createRunCheck(t.deps);
    await rc.run(lab("function"), "/f");
    (t.deps as any).sealingKey = async () => KEY;
    const add = (t.deps as any).outbox.add;
    (t.deps as any).outbox.add = async () => {
      throw new Error("disk full");
    };
    await assert.rejects(rc.flush(), { message: "disk full" });
    assert.equal(await rc.pending(), 1);
    (t.deps as any).outbox.add = add;
    await rc.flush();
    assert.equal(t.queued.length, 1);
    assert.equal(await rc.pending(), 0);
  });

  it("a verdict that arrives while the flush sends is not taken back by the flush", async () => {
    const t = setup();
    const rc = createRunCheck(t.deps);
    const seen = states(rc);
    (t.deps as any).outbox.flush = async () => {
      const id = t.attemptsAdded[0]!.attemptId!;
      await rc.answer(keyOf(ID), id, confirmedOf(id));
    };
    await rc.run(lab("function"), "/f");
    assert.equal(t.attemptsAdded[0]!.status, "confirmed");
    const last = seen.at(-1)!;
    assert.ok(last.phase === "finished" && last.status === "confirmed");
  });

  it("a late still-checking answer shows what the store kept, not what it asked for", async () => {
    const t = setup();
    const rc = createRunCheck(t.deps);
    const seen = states(rc);
    await rc.run(lab("function"), "/f");
    const id = t.attemptsAdded[0]!.attemptId!;
    await rc.answer(
      keyOf(ID),
      id,
      answerOf(id, { agreed: false, results: [result("a", false)] }),
    );
    // This answer read the old status before the verdict was saved.
    const list = (t.deps as any).attempts.list;
    (t.deps as any).attempts.list = async () =>
      (await list()).map((a: Attempt) => ({ ...a, status: "checking" }));
    await rc.answer(keyOf(ID), id, answerOf(id, { status: "checking" }));
    const last = seen.at(-1)!;
    assert.ok(last.phase === "finished" && last.status === "different");
    assert.equal(t.timers.length, 1); // only the poll the run started
  });
});

describe("the strip follows the stored status", () => {
  it("a refused offline attempt shows not checked, not the cached waiting", async () => {
    const t = setup({ stillQueued: true });
    const rc = createRunCheck(t.deps);
    const seen = states(rc);
    await rc.run(lab("function"), "/f");
    const id = t.attemptsAdded[0]!.attemptId!;
    assert.ok((seen.at(-1) as any).status === "waiting");
    await rc.setStatus(keyOf(ID), id, "not-checked");
    const last = seen.at(-1)!;
    assert.ok(last.phase === "finished" && last.status === "not-checked");
  });

  it("a merged server history that finished the attempt shows its verdict", async () => {
    const t = setup();
    const rc = createRunCheck(t.deps);
    const seen = states(rc);
    await rc.run(lab("function"), "/f");
    assert.ok((seen.at(-1) as any).status === "checking");
    // The history merge wrote this behind the run's back.
    t.attemptsAdded[0]!.status = "confirmed";
    t.attemptsAdded[0]!.server = {
      passed: 1,
      total: 1,
      results: [],
      nodeVersion: null,
    };
    await rc.resync(keyOf(ID));
    const last = seen.at(-1)!;
    assert.ok(last.phase === "finished" && last.status === "confirmed");
    assert.equal(t.bar.text, "$(pass-filled) Passed");
  });
});

describe("a run that lost the lab to a newer run", () => {
  it("keeps its attempt in the history and sends it, but does not replace what the newer run shows", async () => {
    const t = setup({ results: [[result("a", true)], [result("a", true)]] });
    const rc = createRunCheck(t.deps);
    const seen = states(rc);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let sends = 0;
    // Only the first run's send waits.
    (t.deps as any).outbox.flush = async () => {
      if (sends++ === 0) await gate;
    };
    const first = rc.run(lab("function"), "/f");
    await settle();
    await rc.run(lab("function"), "/f");
    const second = t.attemptsAdded[1]!;
    release();
    await first;
    assert.equal(t.attemptsAdded.length, 2);
    assert.equal(t.queued.length, 2);
    // What the lab shows is still the second run's attempt, and its answer reaches it.
    const last = seen.at(-1)!;
    assert.ok(
      last.phase === "finished" && last.attempt.attemptId === second.attemptId,
    );
    await rc.answer(
      keyOf(ID),
      second.attemptId!,
      confirmedOf(second.attemptId!),
    );
    const after = seen.at(-1)!;
    assert.ok(
      after.phase === "finished" &&
        after.attempt.attemptId === second.attemptId &&
        after.status === "confirmed",
    );
  });
});

describe("one account at a time", () => {
  it("another account's folder is not run: no attempt is saved or sent", async () => {
    const t = setup({ author: "acct-B" });
    await createRunCheck(t.deps).run(
      { ...lab("function"), account: "acct-A" },
      "/f",
    );
    assert.deepEqual(t.addedFor, []);
    assert.deepEqual(t.queued, []);
    assert.deepEqual(t.revealed, []);
  });

  it("the account is fixed when the run starts: a sign-in switch during the run does not move the attempt", async () => {
    const t = setup({ author: "acct-A" });
    const who = { current: "acct-A" };
    (t.deps as any).api.account = async () => who.current;
    // B signs in while the folder is being saved.
    (t.deps as any).saveFiles = async () => void (who.current = "acct-B");
    await createRunCheck(t.deps).run(lab("function"), "/f");
    assert.deepEqual(t.addedFor, ["acct-A"]);
    assert.deepEqual(
      t.queued.map((q) => q.author),
      ["acct-A"],
    );
  });

  it("a run whose account changed before it ended saves the attempt for its author but shows nothing", async () => {
    const t = setup({ author: "acct-A" });
    const who = { current: "acct-A" };
    (t.deps as any).api.account = async () => who.current;
    // B signs in while the folder is being saved; nobody told the run-check (no accountChanged).
    (t.deps as any).saveFiles = async () => void (who.current = "acct-B");
    const rc = createRunCheck(t.deps);
    const seen = states(rc);
    await rc.run(lab("function"), "/f");
    assert.deepEqual(t.addedFor, ["acct-A"]);
    assert.deepEqual(
      t.queued.map((q) => q.author),
      ["acct-A"],
    );
    assert.ok(!t.written.some((l) => l.includes("attempt 1")));
    assert.ok(!seen.some((s) => s.phase === "finished"));
    assert.deepEqual(t.reports, []);
  });

  it("when another account signs in during the very first run, the run is still saved but never shown", async () => {
    const t = setup({ author: "acct-A" });
    const who = { current: "acct-A" };
    (t.deps as any).api.account = async () => who.current;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    (t.deps as any).runChecks = async () => {
      await gate;
      return { results: [result("a", true)], durationMs: 9 } as CheckReport;
    };
    const rc = createRunCheck(t.deps);
    const seen = states(rc);
    const running = rc.run(lab("function"), "/f"); // the site has no earlier result
    await settle();
    who.current = "acct-B";
    await rc.accountChanged(SITE);
    release();
    await running;
    assert.deepEqual(t.addedFor, ["acct-A"]); // kept for its author
    assert.ok(!t.written.some((l) => l.includes("attempt 1")));
    assert.ok(!seen.some((s) => s.phase === "finished"));
    assert.equal(seen.at(-1)!.phase, "idle");
  });

  it("an older run that is still deciding what to show does not publish over a newer run of the lab", async () => {
    const t = setup({
      author: "acct-A",
      results: [[result("a", true)], [result("a", true)]],
    });
    let afterList = false;
    let gated = false;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const list = (t.deps as any).attempts.list;
    (t.deps as any).attempts.list = async (...a: unknown[]) => {
      afterList = true;
      return list(...a);
    };
    // The first run's last account lookup (just before it would publish) is slow.
    (t.deps as any).api.account = async () => {
      if (afterList && !gated) {
        gated = true;
        await gate;
      }
      return "acct-A";
    };
    const rc = createRunCheck(t.deps);
    const seen = states(rc);
    const first = rc.run(lab("function"), "/f");
    await settle();
    await rc.run(lab("function"), "/f"); // takes the lab while the first is still waiting
    release();
    await first;
    const lastFinished = seen.filter((s) => s.phase === "finished").at(-1)!;
    assert.ok(
      lastFinished.phase === "finished" &&
        lastFinished.attempt.attemptId === t.attemptsAdded[1]!.attemptId,
    );
  });

  it("says Checking before the checks are fetched, and a failed fetch leaves its reason", async () => {
    const t = setup({ suite: false }); // the checks were never downloaded
    const read = (t.deps as any).suites.read;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    (t.deps as any).suites.read = async (...a: unknown[]) => {
      await gate;
      return read(...a);
    };
    const rc = createRunCheck(t.deps);
    const seen = states(rc);
    const running = rc.run(lab("function"), "/f");
    await settle();
    assert.equal(seen.at(-1)!.phase, "running");
    assert.equal(t.bar.text, "Checking…");
    release();
    await running;
    assert.equal(seen.at(-1)!.phase, "stopped");
  });

  it("Stop does not wait for a slow site", async () => {
    const t = setup();
    const { read } = (t.deps as any).suites;
    const { readFiles } = t.deps as any;
    const rc = createRunCheck(t.deps);
    const seen = states(rc);
    const never = () => new Promise(() => {});
    for (const slow of ["checks", "files"]) {
      (t.deps as any).suites.read = slow === "checks" ? never : read;
      (t.deps as any).readFiles = slow === "files" ? never : readFiles;
      const running = rc.run(lab("function"), "/f");
      await settle();
      assert.equal(seen.at(-1)!.phase, "running");
      rc.halt();
      // A check that is picked now runs: the stopped one is not in its way.
      (t.deps as any).suites.read = read;
      (t.deps as any).readFiles = readFiles;
      const before = t.some.length;
      await rc.runSome(lab("function"), "/f", ["a"]);
      assert.equal(t.some.length, before + 1);
      await running;
      assert.equal(seen.at(-1)!.phase, "idle");
    }
    assert.equal(t.attemptsAdded.length, 0);
  });

  it("a run whose account changed while its checks were loading never starts its display", async () => {
    const t = setup({ author: "acct-A" });
    const who = { current: "acct-A" };
    (t.deps as any).api.account = async () => who.current;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const read = (t.deps as any).suites.read;
    (t.deps as any).suites.read = async (...a: unknown[]) => {
      await gate;
      return read(...a);
    };
    const rc = createRunCheck(t.deps);
    const seen = states(rc);
    const running = rc.run(lab("function"), "/f");
    await settle();
    // A saw "Checking" at once; B must not.
    seen.length = 0;
    t.calls.length = 0;
    who.current = "acct-B"; // B signs in while the lab's checks are loading
    await rc.accountChanged(SITE);
    release();
    await running;
    assert.ok(!seen.some((s) => s.phase === "running"));
    assert.equal(seen.at(-1)!.phase, "idle"); // nothing leaves the strip disabled
    assert.ok(t.calls.includes("hide"));
    assert.ok(!t.calls.includes("show"));
    assert.deepEqual(t.addedFor, ["acct-A"]); // the attempt is still its author's
    assert.ok(!t.written.some((l) => l.includes("attempt 1")));
  });

  it("a revoked run does not print its set-up errors either", async () => {
    const t = setup({ author: "acct-A", suite: false }); // the checks were never downloaded
    const who = { current: "acct-A" };
    (t.deps as any).api.account = async () => who.current;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const read = (t.deps as any).suites.read;
    (t.deps as any).suites.read = async (...a: unknown[]) => {
      await gate;
      return read(...a);
    };
    const rc = createRunCheck(t.deps);
    const running = rc.run(lab("function"), "/f");
    await settle();
    who.current = "acct-B";
    await rc.accountChanged(SITE);
    t.written.length = 0;
    release();
    await running;
    assert.deepEqual(t.written, []);
  });

  it("when another account signs in, the old account's result is taken back from the course list", async () => {
    const t = setup({ author: "acct-A" });
    const who = { current: "acct-A" };
    (t.deps as any).api.account = async () => who.current;
    const rc = createRunCheck(t.deps);
    await rc.run(lab("function"), "/f");
    const before = t.cleared();
    who.current = "acct-B";
    await rc.accountChanged(SITE);
    assert.equal(t.cleared(), before + 1);
  });

  it("an answer for account A is written to A's record, and shows nothing while B is signed in", async () => {
    const t = setup({ author: "acct-A" });
    const who = { current: "acct-A" };
    (t.deps as any).api.account = async () => who.current;
    const rc = createRunCheck(t.deps);
    const seen = states(rc);
    await rc.run(lab("function"), "/f");
    const id = t.attemptsAdded[0]!.attemptId!;
    who.current = "acct-B"; // before the screen was cleared
    const before = seen.length;
    const reported = t.reports.length;
    await rc.answer(
      keyOf(ID),
      id,
      answerOf(id, { agreed: true, results: [result("a", true)] }),
      "acct-A",
    );
    assert.equal(t.statusWho.at(-1), "acct-A");
    assert.equal(t.attemptsAdded[0]!.status, "confirmed"); // kept for A
    assert.equal(seen.length, before);
    assert.equal(t.reports.length, reported);
    // The server's refusal goes to A's record the same way.
    const t2 = setup({ author: "acct-A", results: [[result("a", true)]] });
    (t2.deps as any).api.account = async () => who.current;
    const rc2 = createRunCheck(t2.deps);
    who.current = "acct-A";
    await rc2.run(lab("function"), "/f");
    who.current = "acct-B";
    await rc2.setStatus(
      keyOf(ID),
      t2.attemptsAdded[0]!.attemptId!,
      "not-checked",
      "acct-A",
    );
    assert.equal(t2.statusWho.at(-1), "acct-A");
    assert.equal(t2.attemptsAdded[0]!.status, "not-checked");
  });

  it("two flushes overlapping never queue one attempt twice", async () => {
    const t = setup({
      key: false,
      results: [[result("a", true)], [result("a", true)]],
    });
    const rc = createRunCheck(t.deps);
    await rc.run(lab("function"), "/f");
    await rc.run(lab("function", OTHER), "/f");
    assert.equal(await rc.pending(), 2);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let asked = 0;
    (t.deps as any).sealingKey = async () => {
      if (asked++ === 0) await gate; // the first flush pauses on the first attempt
      return KEY;
    };
    const first = rc.flush();
    await settle();
    await rc.flush(); // queues the second attempt, then ends
    release();
    await first; // carries on from its earlier list: the second is no longer its to queue
    assert.deepEqual(
      t.queued.map((q) => q.attemptId).sort(),
      t.attemptsAdded.map((a) => a.attemptId!).sort(),
    );
  });

  it("after a window reload, a waiting attempt with no queued copy is rebuilt from the history and sent", async () => {
    const t = setup({ key: false });
    await createRunCheck(t.deps).run(lab("function"), "/f"); // offline, no key: waiting
    const made = t.attemptsAdded[0]!;
    assert.equal(made.status, "waiting");
    assert.deepEqual(t.queued, []);
    // The window reloads: a new run-check knows nothing of it.
    const rc = createRunCheck(t.deps);
    (t.deps as any).sealingKey = async () => KEY;
    assert.equal(await rc.pending(), 1); // the index knows of it before anything is rebuilt
    await rc.rebuild(keyOf(ID));
    assert.equal(await rc.pending(), 1);
    await rc.rebuild(keyOf(ID)); // asked again: still one
    assert.equal(await rc.pending(), 1);
    await rc.flush();
    assert.equal(t.queued.length, 1);
    const { author, attemptId, envelope } = t.queued[0]!;
    assert.equal(author, "acct-A");
    assert.equal(attemptId, made.attemptId);
    const plain = open(envelope);
    assert.deepEqual(attemptPlainSchema.safeParse(plain).error, undefined);
    assert.equal(plain.madeAt, made.at);
    assert.equal(plain.assignmentId, ID);
    assert.deepEqual(plain.files, [{ path: "main.js", content: "x" }]);
    assert.deepEqual(plain.results, [{ id: "a", passed: true, ms: 3 }]);
  });

  it("a reloaded window finds and sends a waiting attempt from the index, without being told which lab", async () => {
    const t = setup({ key: false });
    await createRunCheck(t.deps).run(lab("function"), "/f"); // offline, no key: waiting
    const made = t.attemptsAdded[0]!;
    const rc = createRunCheck(t.deps); // reloaded; no lab folder is opened
    assert.equal(await rc.pending(), 1); // so the retry timer will flush
    (t.deps as any).sealingKey = async () => KEY; // the site is back
    await rc.rebuildAll();
    await rc.flush();
    assert.deepEqual(
      t.queued.map((q) => [q.attemptId, q.author]),
      [[made.attemptId, "acct-A"]],
    );
  });

  it("the index never sends one account's waiting attempt while another is signed in", async () => {
    const t = setup({ key: false, author: "acct-A" });
    await createRunCheck(t.deps).run(lab("function"), "/f");
    (t.deps as any).api.account = async () => "acct-B"; // B signed in on this computer
    (t.deps as any).sealingKey = async () => KEY;
    const rc = createRunCheck(t.deps);
    assert.equal(await rc.pending(), 0);
    await rc.rebuildAll();
    await rc.flush();
    assert.deepEqual(t.queued, []);
  });

  it("one lab whose log cannot be read stops neither the count nor the other labs", async () => {
    const t = setup({ key: false });
    await createRunCheck(t.deps).run(lab("function"), "/f"); // waiting, in lab ID
    const d = t.deps as any;
    const good = d.attempts.list;
    const index = d.attempts.waiting;
    d.attempts.waiting = async () => [
      { labKey: keyOf(OTHER), account: "acct-A", attemptId: "broken-lab" },
      ...(await index()),
    ];
    d.attempts.list = async (labKey: string) => {
      if (labKey === keyOf(OTHER)) throw new Error("EIO: log unreadable");
      return good(labKey);
    };
    const rc = createRunCheck(t.deps); // a reloaded window
    assert.equal(await rc.pending(), 1); // the readable lab is still counted
    await assert.rejects(rc.rebuildAll(), /EIO/); // reported, after every lab was tried
    assert.equal(await rc.pending(), 1); // lab ID was rebuilt all the same
    d.sealingKey = async () => KEY;
    await rc.flush();
    assert.equal(t.queued.length, 1);
  });

  it("a recovered copy is not queued when the history already says the attempt moved on", async () => {
    const t = setup({ key: false });
    await createRunCheck(t.deps).run(lab("function"), "/f");
    const rc = createRunCheck(t.deps);
    await rc.rebuildAll(); // recovered into this window
    // Meanwhile another window sent it and the answer was recorded.
    t.attemptsAdded[0]!.status = "checking";
    (t.deps as any).sealingKey = async () => KEY;
    await rc.flush();
    assert.deepEqual(t.queued, []);
    assert.equal(await rc.pending(), 0);
  });

  it("a recovered copy dropped because the history moved on shows the stored status and keeps polling a checking one", async () => {
    const t = setup({
      key: false,
      get: async () => answerOf("x", { status: "checking" }),
    });
    await createRunCheck(t.deps).run(lab("function"), "/f");
    const rc = createRunCheck(t.deps);
    await rc.rebuildAll();
    t.attemptsAdded[0]!.status = "checking"; // another window sent it and recorded that
    (t.deps as any).sealingKey = async () => KEY;
    t.refreshed.splice(0);
    t.timers.splice(0);
    await rc.flush();
    assert.deepEqual(t.queued, []); // never sent twice
    assert.deepEqual(t.refreshed, [keyOf(ID)]); // this window shows what is stored
    assert.equal(t.timers.length, 1); // and waits for the verdict
  });

  it("a verdict asked for from the index is asked for as the account that made the attempt, even after another signs in", async () => {
    const who = { current: "acct-A" };
    const asked: unknown[] = [];
    const t = setup({ get: async () => answerOf("x", { status: "checking" }) });
    const d = t.deps as any;
    await createRunCheck(t.deps).run(lab("function"), "/f"); // A's attempt, checking
    d.api.account = async () => who.current;
    d.api.get = async (
      _s: string,
      _p: string,
      _schema: unknown,
      account?: unknown,
    ) => {
      asked.push(account);
      throw new ApiError(0, "offline");
    };
    const rc = createRunCheck(t.deps);
    who.current = "acct-B"; // B signed in after the lab was picked for A
    await rc.reask(keyOf(ID), "acct-A");
    assert.deepEqual(asked, ["acct-A"]); // never B's name, never B's token
  });

  it("an attempt the outbox cannot take yet stays for the next flush and does not stop the others", async () => {
    const t = setup({
      key: false,
      results: [[result("a", true)], [result("a", true)]],
    });
    const rc = createRunCheck(t.deps);
    await rc.run(lab("function"), "/f");
    await rc.run(lab("function", OTHER), "/f");
    const d = t.deps as any;
    d.sealingKey = async () => KEY;
    const add = d.outbox.add;
    let busy = true;
    d.outbox.add = async (...args: unknown[]) => {
      if (busy && args[3] === t.attemptsAdded[0]!.attemptId)
        throw new Error("another window is queuing it");
      return add(...args);
    };
    await assert.rejects(rc.flush(), /another window/); // reported, after the others were queued
    assert.deepEqual(
      t.queued.map((q) => q.attemptId),
      [t.attemptsAdded[1]!.attemptId],
    );
    assert.equal(await rc.pending(), 1); // the first is still ours to send
    busy = false;
    await rc.flush();
    assert.equal(t.queued.length, 2);
  });

  it("asking again from the index leaves out the labs the caller has asked for already", async () => {
    let answer: unknown = answerOf("x", { status: "checking" });
    const t = setup({ get: async () => answer });
    const rc = createRunCheck(t.deps);
    await rc.run(lab("function"), "/f");
    t.timers.splice(0);
    const reloaded = createRunCheck(t.deps);
    const done = new Set<string>();
    await reloaded.reaskAll(done);
    assert.deepEqual([...done], [keyOf(ID)]); // the folder loop skips this lab
    const gets = t.gets.length;
    await reloaded.reaskAll(done); // asked for once: not again
    assert.equal(t.gets.length, gets);
  });

  it("a verdict is asked for again from the index, without any lab folder", async () => {
    let answer: unknown = answerOf("x", { status: "checking" });
    const t = setup({ get: async () => answer });
    const rc = createRunCheck(t.deps);
    await rc.run(lab("function"), "/f");
    const id = t.attemptsAdded[0]!.attemptId!;
    t.timers.splice(0); // the poll gave up, or the window was reloaded
    answer = answerOf(id, { agreed: true, results: [result("a", true)] });
    const reloaded = createRunCheck(t.deps);
    await reloaded.reaskAll();
    assert.equal(t.attemptsAdded[0]!.status, "confirmed");
  });

  it("two recoveries at once queue a waiting attempt once", async () => {
    const t = setup({ key: false });
    await createRunCheck(t.deps).run(lab("function"), "/f");
    const rc = createRunCheck(t.deps); // a reloaded window
    (t.deps as any).sealingKey = async () => KEY;
    (t.deps as any).outbox.has = async (id: string) =>
      t.queued.some((q) => q.attemptId === id);
    const gates: Array<() => void> = [];
    // Each rebuild waits here (for the learner's node version), as a slow `node -v` would.
    (t.deps as any).nodePath = () =>
      new Promise<string>((r) => gates.push(() => r("node")));
    const first = rc.rebuild(keyOf(ID)); // start-up
    const second = rc.rebuild(keyOf(ID)); // the stream became ready
    await settle();
    gates[0]!();
    await first;
    await rc.flush(); // sent: out of memory, in the outbox
    gates.slice(1).forEach((g) => g());
    await second;
    await rc.flush();
    assert.equal(t.queued.length, 1);
    assert.equal(await rc.pending(), 0);
  });

  it("a rebuild leaves alone what is already queued or already answered", async () => {
    const queuedAlready = setup({ key: false, stillQueued: true });
    await createRunCheck(queuedAlready.deps).run(lab("function"), "/f");
    const rc = createRunCheck(queuedAlready.deps);
    await rc.rebuild(keyOf(ID)); // the outbox has it
    assert.equal(await rc.pending(), 0);
    const answered = setup({ key: false });
    await createRunCheck(answered.deps).run(lab("function"), "/f");
    answered.attemptsAdded[0]!.status = "checking";
    const rc2 = createRunCheck(answered.deps);
    await rc2.rebuild(keyOf(ID));
    assert.equal(await rc2.pending(), 0);
  });
});

describe("asking for a verdict again", () => {
  it("a failed fetch after coding.checked is retried by polling even while the stream is live", async () => {
    let fail = true;
    let answer: unknown;
    const t = setup({
      streamLive: true,
      get: async () => {
        if (fail) throw new ApiError(0, "offline");
        return answer;
      },
    });
    const rc = createRunCheck(t.deps);
    await rc.run(lab("function"), "/f");
    const id = t.attemptsAdded[0]!.attemptId!;
    await rc.checked(SITE, ID, id); // the event came; the fetch failed
    assert.equal(t.gets.length, 1);
    fail = false;
    answer = confirmedOf(id);
    t.timers.shift()!();
    await settle();
    assert.equal(t.gets.length, 2);
    assert.equal(t.attemptsAdded[0]!.status, "confirmed");
  });

  it("a failed fetch while the attempt is still waiting is asked again once it is checking, even with a live stream", async () => {
    let fail = true;
    const t = setup({
      streamLive: true,
      stillQueued: true, // coding.checked beat the POST's answer: still waiting
      get: async () => {
        if (fail) throw new ApiError(0, "offline");
        return confirmedOf(t.attemptsAdded[0]!.attemptId!);
      },
    });
    const rc = createRunCheck(t.deps);
    await rc.run(lab("function"), "/f");
    const id = t.attemptsAdded[0]!.attemptId!;
    await rc.checked(SITE, ID, id);
    assert.equal(t.gets.length, 1);
    t.attemptsAdded[0]!.status = "checking"; // the POST's answer arrives
    await rc.resync(keyOf(ID));
    fail = false;
    t.timers.shift()!(); // the stream already told of the verdict, so only this ask can find it
    await settle();
    assert.equal(t.gets.length, 2);
    assert.equal(t.attemptsAdded[0]!.status, "confirmed");
  });

  it("a failed fetch for an attempt that has already ended is not remembered", async () => {
    const t = setup({
      streamLive: true,
      get: async () => {
        t.attemptsAdded[0]!.status = "not-checked"; // it ended while it was asked about
        throw new ApiError(0, "offline");
      },
    });
    const rc = createRunCheck(t.deps);
    await rc.run(lab("function"), "/f");
    const id = t.attemptsAdded[0]!.attemptId!;
    await rc.checked(SITE, ID, id);
    assert.equal(t.gets.length, 1);
    t.attemptsAdded[0]!.status = "checking"; // reopened by hand
    await rc.resync(keyOf(ID));
    t.timers.shift()!(); // the stream covers it: nothing to ask
    await settle();
    assert.equal(t.gets.length, 1);
  });

  it("the retries stop after the usual 2 minutes", async () => {
    const t = setup({
      streamLive: true,
      get: async () => {
        throw new ApiError(0, "offline");
      },
    });
    const rc = createRunCheck(t.deps);
    await rc.run(lab("function"), "/f");
    await rc.checked(SITE, ID, t.attemptsAdded[0]!.attemptId!);
    for (let i = 0; i < 12; i++) {
      t.timers.splice(0)[0]!();
      await settle();
    }
    assert.equal(t.timers.length, 0);
    assert.equal(t.gets.length, 13);
  });

  it("a stream open for another site does not excuse this site's attempt from polling", async () => {
    const t = setup({
      streamLive: true,
      streamFor: "https://other.test",
      get: async () => answerOf("x", { status: "checking" }),
    });
    const rc = createRunCheck(t.deps);
    await rc.run(lab("function"), "/f");
    t.timers.shift()!();
    await settle();
    assert.equal(t.gets.length, 1);
  });
});
