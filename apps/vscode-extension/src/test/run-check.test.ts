import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { CheckReport, CheckResult } from "@veolms/code-checker";

import { ApiError } from "../api.ts";
import type { Attempt } from "../attempts.ts";
import type { LabState } from "../lab-state.ts";
import { NOT_DOWNLOADED, type LabSuite } from "../lab-suite.ts";
import { showLab } from "../lab-run.ts";
import { createLazyTerminal } from "../lazy-terminal.ts";
import { createRunCheck, type RunState } from "../run-check.ts";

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
  tests: { format: "cases", cases: [] } as never,
  supportFiles: [],
  readOnlyFiles: [],
  hints: [],
  settings: { showHiddenInputs: false } as never,
});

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
  } = {},
) {
  const kind = opts.kind ?? "function";
  const calls: string[] = [];
  const written: string[] = [];
  const attemptsAdded: Attempt[] = [];
  const marked: Array<[number, boolean]> = [];
  const posts: Array<{ path: string; body: any }> = [];
  const programs: any[] = [];
  const runs: Array<{ signal?: AbortSignal }> = [];
  const interrupts: Array<() => void> = [];
  const bar = {
    text: "",
    show: () => calls.push("show"),
    hide: () => calls.push("hide"),
  };
  let runIndex = 0;
  const deps = {
    api: {
      get: async () => {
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
      add: async (_k: string, _f: unknown, report: CheckReport) => {
        if (opts.addThrows) throw new Error("disk full");
        const a: Attempt = {
          n: attemptsAdded.length + 1,
          at: "",
          versionId: VERSION,
          files: {},
          passed: report.results.filter((r) => r.passed).length,
          total: report.results.length,
          results: report.results,
          sent: "not-sent",
        };
        attemptsAdded.push(a);
        return a;
      },
      markSent: async (_k: string, n: number, p: boolean) => {
        marked.push([n, p]);
      },
    } as never,
    suites: {
      read: async () => (opts.suite === false ? undefined : suiteOf(kind)),
      write: async () => {},
    },
    terminal: {
      show: () => calls.push("terminal.show"),
      clear: () => calls.push("clear"),
      onInterrupt: (l: () => void) => void interrupts.push(l),
      write: (lines: string[]) => written.push(...lines),
      runProgram: async (a: unknown) => {
        calls.push("program");
        programs.push(a);
      },
    } as never,
    harness: "/h/check-harness.js",
    nodePath: opts.nodePath ?? (async () => "node"),
    saveFiles: async () => void calls.push("save"),
    readFiles: async () => [{ path: "main.js", content: "x" }],
    statusBar: bar,
    reportResult: () => {
      bar.text = "page";
    },
    freePort: async () => 4567,
    runChecks: async (_input: unknown, o: any) => {
      calls.push("checks");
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
    marked,
    posts,
    programs,
    runs,
    bar,
    interrupts,
  };
}

describe("run & check", () => {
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

  it("node labs run the program for 1500 ms with PORT before the checks; function labs skip it", async () => {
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

  it("the finished report is sent with today's submit and the attempt is marked sent", async () => {
    const t = setup();
    const rc = createRunCheck(t.deps);
    const states: RunState[] = [];
    rc.onState((e) => states.push(e.state));
    await rc.run(lab("function"), "/f");
    assert.equal(t.posts[0]!.path, `/coding-assignments/${ID}/submissions`);
    assert.equal(t.posts[0]!.body.versionId, VERSION);
    assert.equal(t.posts[0]!.body.suiteHash, "sh");
    assert.deepEqual(t.posts[0]!.body.results, [
      { id: "a", passed: true, ms: 3 },
    ]);
    assert.equal(t.posts[0]!.body.durationMs, 9);
    assert.deepEqual(t.marked, [[1, true]]);
    const last = states.at(-1)!;
    assert.ok(last.phase === "finished" && last.sent === "sent");
  });

  it("offline, the attempt is kept as not-sent and the run still shows its results", async () => {
    const t = setup({
      post: async () => {
        throw new ApiError(0, "offline");
      },
    });
    const rc = createRunCheck(t.deps);
    const states: RunState[] = [];
    rc.onState((e) => states.push(e.state));
    await rc.run(lab("function"), "/f");
    assert.deepEqual(t.marked, []);
    const last = states.at(-1)!;
    assert.ok(last.phase === "finished" && last.sent === "not-sent");
    assert.ok(t.written.some((l) => l.includes("1 of 1")));
  });

  it("a lab without a downloaded suite writes NOT_DOWNLOADED to the terminal", async () => {
    const t = setup({ suite: false });
    await createRunCheck(t.deps).run(lab("function"), "/f");
    assert.ok(t.written.includes(NOT_DOWNLOADED));
    assert.equal(t.attemptsAdded.length, 0);
  });

  it('the status bar reads "✗ 2 checks failing" then "✓ 8 of 8"', async () => {
    const bad = [result("a", false), result("b", false), result("c", true)];
    const good = Array.from({ length: 8 }, (_, i) => result(`t${i}`, true));
    const t = setup({ results: [bad, good] });
    const rc = createRunCheck(t.deps);
    await rc.run(lab("function"), "/f");
    assert.equal(t.bar.text, "✗ 2 checks failing");
    await rc.run(lab("function"), "/f");
    assert.equal(t.bar.text, "✓ 8 of 8");
  });

  it("the run's text is not overwritten by the result it reports", async () => {
    const t = setup();
    await createRunCheck(t.deps).run(lab("function"), "/f");
    assert.equal(t.bar.text, "✓ 1 of 1");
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

  it("a run replaced while Node is being found leaves no terminal text and no state", async () => {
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
      seen.filter(([k]) => k === keyOf(ID)),
      [],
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
    assert.equal(t.calls.at(-1), "hide");
    assert.equal(t.attemptsAdded.length, 0);
  });

  it("no downloaded suite: the status bar of the last lab is hidden, nothing is stuck", async () => {
    const t = setup({ suite: false });
    const rc = createRunCheck(t.deps);
    const seen = phases(rc);
    await rc.run(lab("function"), "/f");
    assert.deepEqual(seen, []);
    assert.equal(t.calls.at(-1), "hide");
  });

  it("no Node: the status bar is hidden and no run is shown", async () => {
    const t = setup({
      nodePath: async () => {
        throw new Error("Node.js is missing.");
      },
    });
    const rc = createRunCheck(t.deps);
    const seen = phases(rc);
    await rc.run(lab("function"), "/f");
    assert.deepEqual(seen, []);
    assert.ok(t.written.includes("Node.js is missing."));
    assert.equal(t.calls.at(-1), "hide");
  });

  it("an error thrown after the run began leaves the lab idle and still throws", async () => {
    const t = setup({ addThrows: true });
    const rc = createRunCheck(t.deps);
    const seen = phases(rc);
    await assert.rejects(rc.run(lab("function"), "/f"), {
      message: "disk full",
    });
    assert.equal(seen.at(-1)![1], "idle");
    assert.equal(t.calls.at(-1), "hide");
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
    assert.equal(t.bar.text, "✗ Could not run the checks");
    assert.ok(!t.calls.includes("hide"));
    assert.equal(seen.at(-1)![1], "idle");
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
});
