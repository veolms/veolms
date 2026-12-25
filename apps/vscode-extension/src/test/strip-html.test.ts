import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { CheckReport } from "@veolms/code-checker";

import type { Attempt } from "../attempts.ts";
import { logoSvg } from "../logo.ts";
import {
  attemptItem,
  CSS,
  parseStripMessage,
  plainTask,
  stripHtml,
  type StripModel,
} from "../strip-html.ts";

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
const row = (n: number, status: Attempt["status"]) => ({
  n,
  at: "2026-12-17T10:00:00.000Z",
  passed: 5,
  total: 8,
  status,
  results: report(5, 8).results,
});
const finished = (
  status: Attempt["status"] = "confirmed",
  over: { report?: CheckReport; server?: Attempt["server"] } = {},
): StripModel["state"] => ({
  phase: "finished",
  attempt: row(7, status) as Attempt,
  report: over.report ?? report(6, 8),
  status,
  server: over.server,
  folder: "/lab",
  entry: "server.js",
  files: ["server.js"],
  showHiddenInputs: false,
});
const model = (over: Partial<StripModel> = {}): StripModel => ({
  title: "Answer /health with JSON",
  task: "Reply to GET /health.",
  state: finished(),
  attempts: [row(7, "confirmed"), row(6, "waiting")],
  mac: false,
  logo: logoSvg("procodrr"),
  checks: [],
  ...over,
});
const html = (m: StripModel) => stripHtml(m, "N0NCE", "vscode-resource:");

const server = (passed: number, total: number, rerun?: boolean) => ({
  passed,
  total,
  nodeVersion: null,
  results: report(passed, total).results,
  ...(rerun !== undefined && { rerun }),
});
/** How many rows carry each hidden word. */
const marks = (out: string) =>
  ["Passed", "Failed", "Not run yet"].map(
    (w) => out.split(`aria-label="${w}"`).length - 1,
  );
/** Two checks of a function lab, both failed at the entry function. */
const twoChecks = (
  over: Partial<CheckReport["results"][number]> = {},
): CheckReport => ({
  durationMs: 1,
  results: ["Adds 2 and 3", "Adds 10 and 5"].map((name, i) => ({
    id: `t${i}`,
    name,
    hidden: false,
    passed: false,
    ms: 1,
    expected: i ? "15" : "5",
    actual: "0",
    ...over,
  })),
});
const failedRun = (
  r: CheckReport = twoChecks(),
  over: Record<string, unknown> = {},
) =>
  ({
    ...finished("waiting", { report: r }),
    entry: "index.js",
    files: ["index.js", "helper.js"],
    entryLine: 2,
    ...over,
  }) as StripModel["state"];

describe("strip html", () => {
  it("draws the title line, the task, the two buttons and one row per check", () => {
    const out = html(model({ position: "Lab 1 of 3", state: failedRun() }));
    assert.match(
      out,
      /<h1 title="Answer \/health with JSON">Answer \/health with JSON<\/h1><span>Lab 1 of 3<\/span>/,
    );
    assert.match(out, /Reply to GET \/health\./);
    assert.match(out, /data-type="task">Read the whole task</);
    assert.match(
      out,
      /data-type="run">[^]*Run &amp; check <kbd>Ctrl\+Enter<\/kbd>/,
    );
    assert.match(out, /data-type="lessons">All lessons</);
    assert.match(out, /Adds 2 and 3/);
    assert.match(out, /Expected 5, got 0\. Line 2/);
    assert.match(out, /Expected 15, got 0\. Line 2/);
    assert.deepEqual(marks(out), [0, 2, 0]);
    // The rows say it: no score, no bar.
    assert.doesNotMatch(out, /checks passed|class="seg/);
    const order = ["<h1 ", "Reply to GET", 'id="run"', "Adds 2 and 3"].map(
      (x) => out.indexOf(x),
    );
    assert.deepEqual(
      order,
      [...order].sort((a, b) => a - b),
    );
  });

  it("a failed row with a place is a button that jumps to it; another file is named", () => {
    const out = html(model({ state: failedRun() }));
    assert.match(out, /<button class="row" data-type="jump" data-n="0">/);
    assert.match(out, /<button class="row" data-type="jump" data-n="1">/);
    const other = html(
      model({
        state: failedRun(twoChecks({ file: "helper.js", line: 7 })),
      }),
    );
    assert.match(other, /Expected 5, got 0\. helper\.js, line 7/);
    const nowhere = html(
      model({ state: failedRun(twoChecks(), { entryLine: undefined }) }),
    );
    assert.doesNotMatch(nowhere, /data-type="jump"|Line \d/);
  });

  it("a long or odd check message stays text and short", () => {
    const out = html(
      model({
        state: failedRun(
          twoChecks({
            expected: undefined,
            message: `<script>alert(1)</script>\n${"y".repeat(4000)}`,
          }),
        ),
      }),
    );
    assert.doesNotMatch(out, /<script>alert/);
    assert.match(out, /&lt;script&gt;alert\(1\)/);
    assert.ok(!out.includes("y".repeat(300)));
    assert.match(out, /overflow-wrap:anywhere/);
  });

  it("says Cmd on a Mac", () => {
    assert.match(html(model({ mac: true })), /<kbd>Cmd\+Enter<\/kbd>/);
    assert.doesNotMatch(html(model({ mac: true })), /<kbd>Ctrl\+Enter/);
    assert.match(html(model()), /<kbd>Ctrl\+Enter<\/kbd>/);
  });

  it('while running the button reads "Checking… 3 of 8", is disabled, and the checks wait', () => {
    const out = html(
      model({
        state: { phase: "running", done: 3, total: 8 },
        checks: ["One", "Two"],
      }),
    );
    assert.match(out, /<button[^>]*id="run"[^>]*disabled/);
    assert.match(out, /Checking… 3 of 8/);
    assert.deepEqual(marks(out), [0, 0, 2]);
  });

  it("a lab not run yet lists its checks as not run", () => {
    const out = html(
      model({
        state: { phase: "idle" },
        attempts: [],
        checks: ["Adds 2 and 3", "<b>Adds 10</b>"],
      }),
    );
    assert.equal((out.match(/Not run yet/g) ?? []).length, 2);
    assert.match(out, /Adds 2 and 3/);
    assert.match(out, /&lt;b&gt;Adds 10&lt;\/b&gt;/);
  });

  it("a stopped run says why, offers the download and Run & check", () => {
    const out = html(
      model({
        state: {
          phase: "stopped",
          message: "Node.js is <missing>.",
          link: { label: "Download Node.js", url: "https://nodejs.org" },
        },
      }),
    );
    assert.match(out, /Node\.js is &lt;missing&gt;\./);
    assert.match(out, /data-type="link">Download Node\.js</);
    // The address stays with the extension: the page only asks for it to be opened.
    assert.doesNotMatch(out, /nodejs\.org/);
    assert.match(out, /Run &amp; check/);
    assert.doesNotMatch(out, /checks passed/);
  });

  it("a Node lab links to the output after a run, stopped or not", () => {
    const request = {
      running: false,
      method: "GET",
      path: "/",
      body: "",
    } as const;
    const stopped = { phase: "stopped", message: "x" } as const;
    for (const state of [stopped, finished()])
      assert.match(
        html(model({ request, state })),
        /data-type="output">See the output</,
      );
    assert.doesNotMatch(
      html(model({ request, state: { phase: "idle" } })),
      /data-type="output"/,
    );
    assert.doesNotMatch(html(model({ state: stopped })), /data-type="output"/);
  });

  it("an old attempt shows its own rows, Restore this code and Back to your code", () => {
    const attempts = [
      { ...row(5, "waiting"), results: twoChecks({ hidden: true }).results },
    ];
    const out = html(model({ viewing: 5, attempts }));
    assert.match(out, /You are looking at attempt 5\./);
    assert.match(out, /data-type="restore" data-n="5">Restore this code</);
    assert.match(out, /data-type="back">Back to your code</);
    assert.match(out, /data-type="lessons"/);
    assert.match(out, /Adds 2 and 3/);
    assert.match(out, /This check is hidden, so its details are not shown\./);
    assert.doesNotMatch(out, /Expected|Run &amp; check|data-type="jump"/);
    assert.match(
      html(model({ viewing: 5, attempts, showHiddenInputs: true })),
      /Expected 5, got 0/,
    );
  });

  it("says plainly how far ProCodrr's check got", () => {
    const off = html(model({ state: finished("waiting") }));
    assert.match(
      off,
      /Waiting to send\. It is sent when you are back online\./,
    );
    assert.match(
      html(model({ state: finished("not-checked") })),
      /ProCodrr could not check this attempt\. Run &amp; check again\./,
    );
    assert.match(
      html(model({ state: finished("checking") })),
      /ProCodrr is checking…/,
    );
    assert.match(
      html(model({ state: finished("different") })),
      /ProCodrr got a different result/,
    );
    assert.match(off, /role="status"/);
  });

  it("signed out, it says to sign in instead of could not check", () => {
    const out = html(
      model({
        state: finished("not-checked"),
        signedOut: true,
        displayName: "VeoLMS",
      }),
    );
    assert.match(out, /Sign in to VeoLMS to have this checked there\./);
    assert.doesNotMatch(out, /could not check this attempt/);
  });

  it("a different result names the two Node.js versions", () => {
    const state = {
      ...finished("different", {
        server: { ...server(1, 2), nodeVersion: "22.1.0" },
      }),
      localNode: "v24.0.0",
    } as StripModel["state"];
    const out = html(model({ state }));
    assert.match(
      out,
      /Node\.js v24\.0\.0 on your computer gave a different result from ProCodrr&#39;s \(v22\.1\.0\)\./,
    );
    // The rows carry the server's checks: no terminal checklist in the panel.
    assert.doesNotMatch(out, /\u001b|Attempt 7 ·/);
  });

  it("a local pass says passed on your computer and nothing about confirmed or saved", () => {
    const out = html(
      model({ state: finished("waiting", { report: report(2, 2) }) }),
    );
    assert.match(out, /Both checks passed\./);
    assert.match(out, /Passed on your computer\./);
    assert.doesNotMatch(out, /Confirmed|Saved/);
  });

  it("only a confirmed pass is called confirmed, and only a re-run one", () => {
    const won = (n: number, rerun: boolean) =>
      html(
        model({
          state: finished("confirmed", {
            report: report(n, n),
            server: server(n, n, rerun),
          }),
        }),
      );
    assert.match(won(2, true), /Both checks passed\. Confirmed by ProCodrr\./);
    assert.match(won(1, true), /The check passed\. Confirmed by ProCodrr\./);
    assert.match(won(3, true), /All 3 checks passed\. Confirmed by ProCodrr\./);
    assert.match(won(2, false), /Both checks passed\. Saved on ProCodrr\./);
    assert.doesNotMatch(won(2, false), /Confirmed by/);
    // The words follow the server's verdict, not the learner's own run.
    const noServer = html(
      model({ state: finished("confirmed", { report: report(8, 8) }) }),
    );
    assert.doesNotMatch(noServer, /Confirmed by|checks passed/);
    // An agreed fail is a fail: nothing about confirmed.
    const failed = html(
      model({
        state: finished("confirmed", { server: server(6, 8, true) }),
      }),
    );
    assert.doesNotMatch(failed, /Confirmed by|checks passed/);
  });

  it("after a disagreement the rows are the server's checks", () => {
    const out = html(
      model({
        state: finished("different", {
          report: report(4, 4),
          server: server(3, 4),
        }),
      }),
    );
    assert.deepEqual(marks(out), [3, 1, 0]);
  });

  it("a server result with its check details pruned still shows its score, not 0 of 0", () => {
    const pruned = { passed: 3, total: 5, nodeVersion: null, results: [] };
    const out = html(
      model({
        state: finished("different", { report: report(6, 8), server: pruned }),
      }),
    );
    assert.match(out, /3 of 5 checks passed/);
    assert.deepEqual(marks(out), [0, 0, 0]);
  });

  it("an attempt in the list says how far its check got", () => {
    const now = Date.parse("2026-12-17T10:04:00.000Z");
    const word = (a: Parameters<typeof attemptItem>[0]) =>
      attemptItem(a, now).description;
    for (const [status, said] of [
      ["waiting", "4 min ago, waiting"],
      ["checking", "4 min ago, checking"],
      ["different", "4 min ago, different"],
      ["not-checked", "4 min ago, not checked"],
      // A result the server took on trust without running it is "saved", not "confirmed".
      ["confirmed", "4 min ago, saved"],
      // A restored copy says nothing about a check.
      ["local", "4 min ago"],
    ] as const)
      assert.equal(word(row(3, status)), said);
    assert.equal(
      word({ ...row(3, "confirmed"), server: server(2, 2, true) }),
      "4 min ago, confirmed",
    );
    assert.equal(
      attemptItem(row(3, "waiting"), now).label,
      "Attempt 3: 5 of 8 passed",
    );
    // The server's count once it has answered.
    assert.equal(
      attemptItem({ ...row(2, "confirmed"), server: server(2, 2) }, now).label,
      "Attempt 2: 2 of 2 passed",
    );
  });

  it("after a window reload the score is the server's when it has answered, else the local one", () => {
    const answered = { passed: 1, total: 2, results: [], nodeVersion: null };
    const idle = { phase: "idle" } as const;
    const out = html(
      model({
        state: idle,
        attempts: [
          { ...row(3, "different"), server: answered },
          row(2, "confirmed"),
        ],
        checks: ["a", "b"],
      }),
    );
    assert.match(out, /1 of 2 checks passed/);
    // Not "Not run yet": it has been run.
    assert.deepEqual(marks(out), [0, 0, 0]);
    assert.match(
      html(model({ state: idle, attempts: [row(3, "waiting")] })),
      /5 of 8 checks passed/,
    );
  });

  it("after a reload an unconfirmed result says so, in the finished run's words", () => {
    const idle = { phase: "idle" } as const;
    const reloaded = (
      status: Attempt["status"],
      over: Partial<StripModel> = {},
    ) =>
      html(
        model({
          state: idle,
          attempts: [{ ...row(3, status), passed: 2, total: 2 }],
          ...over,
        }),
      );
    for (const [status, words] of [
      [
        "waiting",
        "Passed on your computer. It is sent to ProCodrr when you are back online.",
      ],
      ["checking", "Passed on your computer. ProCodrr is checking…"],
      [
        "not-checked",
        "ProCodrr could not check this attempt. Run &amp; check again.",
      ],
      ["different", "ProCodrr got a different result"],
    ] as const) {
      const out = reloaded(status);
      assert.ok(out.includes(words), `${status}: ${out}`);
      assert.match(out, /2 of 2 checks passed/);
    }
    assert.match(
      reloaded("not-checked", { signedOut: true }),
      /Sign in to ProCodrr to have this checked there\./,
    );
    // Restoring old code adds a copy on top: the last real run still speaks.
    assert.ok(
      reloaded("different", {
        attempts: [
          { ...row(4, "local"), passed: 2, total: 2 },
          { ...row(3, "different"), passed: 2, total: 2 },
        ],
      }).includes("ProCodrr got a different result"),
    );
    const confirmed = reloaded("confirmed");
    assert.match(confirmed, /2 of 2 checks passed/);
    assert.doesNotMatch(confirmed, /class="note"/);
  });

  it("draws a tip with its close button only when there is one", () => {
    assert.doesNotMatch(html(model()), /data-type="tipClose"/);
    const out = html(model({ tip: { id: "run", text: "Press <Run>." } }));
    assert.match(out, /Press &lt;Run&gt;\./);
    assert.match(out, /data-type="tipClose" aria-label="Close this tip"/);
    assert.ok(out.indexOf("tipClose") < out.indexOf("Reply to GET"));
  });

  it("the stylesheet uses the theme's colours and sentence case", () => {
    assert.doesNotMatch(CSS, /uppercase|#[0-9a-f]{3,6}\b/i);
    assert.doesNotMatch(html(model({ title: "<img src=x>" })), /<img src=x>/);
  });

  it("the HTML has no remote URLs and a nonce on its only script", () => {
    const out = html(model({ title: "<b>x</b>" }));
    assert.doesNotMatch(out, /https?:\/\//);
    assert.match(out, /default-src 'none'/);
    assert.equal(out.match(/<script/g)?.length, 1);
    assert.match(out, /<script nonce="N0NCE">/);
    assert.doesNotMatch(out, /<b>x<\/b>/);
    assert.doesNotMatch(out, /style="/);
  });

  it("task text is plain: markdown symbols go, two lines stay", () => {
    assert.equal(
      plainTask("# Health\n\nReply to **GET** `/health`.\n- one\n- two"),
      "Health\nReply to GET /health.",
    );
  });

  it("a fence opened and closed on one line is code, not the start of a block", () => {
    assert.equal(
      plainTask("```npm install```\nThen **restart** it."),
      "npm install\nThen restart it.",
    );
  });

  it("code in a task or hint keeps every character", () => {
    assert.equal(
      plainTask(
        "Return `a * b` with **`sum_all(arr[0])`**, not MAX_SIZE or __dirname.\n```js\nif (a * b) {\n  _x(`hi`);\n}\n```\nSee [the _docs_](https://x.dev).",
        Infinity,
      ),
      "Return a * b with sum_all(arr[0]), not MAX_SIZE or __dirname.\nif (a * b) {\n  _x(`hi`);\n}\nSee the docs.",
    );
  });

  it("an unknown or malformed number from the strip is ignored", () => {
    const known = [1, 2];
    assert.deepEqual(parseStripMessage({ type: "restore", n: 2 }, known, 0), {
      type: "restore",
      n: 2,
    });
    assert.deepEqual(parseStripMessage({ type: "jump", n: 0 }, known, 2), {
      type: "jump",
      n: 0,
    });
    assert.deepEqual(parseStripMessage({ type: "jump", n: 1 }, known, 2), {
      type: "jump",
      n: 1,
    });
    for (const type of ["run", "lessons", "output", "link", "tipClose"])
      assert.deepEqual(parseStripMessage({ type }, known, 0), { type });
    for (const bad of [
      null,
      "x",
      5,
      {},
      { type: "boom" },
      { type: "view", n: 2 },
      { type: "restore" },
      { type: "restore", n: 9 },
      { type: "restore", n: 1.5 },
      { type: "restore", n: "1" },
      { type: "restore", n: NaN },
      { type: "jump" },
      { type: "jump", n: -1 },
      { type: "jump", n: 2 },
      { type: "jump", n: 0.5 },
      { type: "jump", n: "0" },
    ])
      assert.equal(parseStripMessage(bad, known, 2), undefined);
  });

  describe("help: hints and the answer", () => {
    it("an open hint that was not fetched says so, with no text", () => {
      const out = helped({ hints: [{ n: 2, waiting: true }] });
      assert.match(out, /Hint 2 \(not loaded yet\)/);
      assert.doesNotMatch(out, /opens after/);
    });
    const helped = (help: StripModel["help"]) => html(model({ help }));

    it("shows an open hint as plain text and a locked one by its count only", () => {
      const out = helped({
        hints: [
          { n: 1, body: "Use <b>+</b> not -" },
          { n: 2, left: 1 },
          { n: 3, left: 3 },
        ],
      });
      assert.match(out, /<h2>Help<\/h2>/);
      assert.match(out, /Use &lt;b&gt;\+&lt;\/b&gt; not -/);
      assert.doesNotMatch(out, /<b>\+<\/b>/);
      assert.match(out, /Hint 2 opens after 1 more try</);
      assert.match(out, /Hint 3 opens after 3 more tries</);
      assert.match(
        helped({ hints: [{ n: 1, left: 1 }] }),
        /A hint opens after 1 wrong try</,
      );
      assert.match(
        helped({ hints: [{ n: 1, left: 2 }] }),
        /A hint opens after 2 wrong tries</,
      );
    });

    it("says more once a failed try is counted", () => {
      const locked = (left: number) =>
        helped({ hints: [{ n: 1, left, counted: true }] });
      assert.match(locked(2), /A hint opens after 2 more wrong tries</);
      assert.match(locked(1), /A hint opens after 1 more wrong try</);
    });

    it("a cut title can be read whole, escaped", () => {
      assert.match(
        html(model({ title: 'Say "hi" <now>' })),
        /<h1 title="Say &quot;hi&quot; &lt;now&gt;">/,
      );
    });

    it("escapes a note and an answer reason", () => {
      const out = helped({
        hints: [],
        answer: { state: "locked", reason: "<script>x</script>" },
        note: "<script>y</script>",
      });
      assert.doesNotMatch(out, /<script>[xy]/);
      assert.match(out, /&lt;script&gt;x/);
      assert.match(out, /&lt;script&gt;y/);
    });

    it("the answer button shows only when ready; offline it is disabled", () => {
      const ready = helped({ hints: [], answer: { state: "ready" } });
      assert.match(
        ready,
        /data-type="answer">[^]*See the answer beside your code/,
      );
      const off = helped({ hints: [], answer: { state: "offline" } });
      assert.match(
        off,
        /<button class="row" disabled>[^]*See the answer \(needs the internet\)/,
      );
      assert.doesNotMatch(off, /data-type="answer"/);
      const locked = helped({
        hints: [],
        answer: { state: "locked", reason: "The answer opens when you pass." },
      });
      assert.doesNotMatch(locked, /See the answer/);
      assert.match(locked, /The answer opens when you pass</);
    });

    it("draws no help column without help", () => {
      assert.doesNotMatch(html(model()), />Help<|class="col side"/);
      assert.doesNotMatch(
        helped({ hints: [], answer: { state: "none" } }),
        /class="col side"/,
      );
    });

    it("keeps the nonce policy, and moves the side under the main column when narrow", () => {
      const out = helped({ hints: [{ n: 1, body: "x" }] });
      assert.match(out, /default-src 'none'/);
      assert.match(out, /@media\(max-width:/);
    });

    it("an answer message is accepted with no extra fields", () => {
      assert.deepEqual(parseStripMessage({ type: "answer" }, [], 0), {
        type: "answer",
      });
    });
  });
});

describe("the win moment", () => {
  const win = (over: Partial<StripModel> = {}) =>
    html(
      model({
        state: finished("checking", { report: report(2, 2) }),
        win: true,
        ...over,
      }),
    );

  it("says so instead of the task, and offers the next lab, Run again and All lessons", () => {
    const out = win({
      task: "Add two numbers.",
      next: { title: "Sum an array" },
    });
    assert.match(out, /<p role="status">Both checks passed\.<\/p>/);
    assert.doesNotMatch(out, /Add two numbers|data-type="task"/);
    assert.match(out, /data-type="next">Next lab: Sum an array</);
    assert.match(out, /id="run" data-type="run">Run again</);
    assert.match(out, /data-type="lessons"/);
    assert.doesNotMatch(out, /Run &amp; check <kbd>/);
    assert.match(out, /Passed on your computer\. ProCodrr is checking…/);
  });

  it("keeps Run & check when there is no next lab", () => {
    const out = win();
    assert.match(out, /id="run" data-type="run">[^]*Run &amp; check <kbd>/);
    assert.doesNotMatch(out, /data-type="next"|Run again/);
  });

  it('heads the column "Want more?" with the answer to compare, and no hints', () => {
    const out = win({
      help: {
        hints: [{ n: 1, body: "Use +" }],
        answer: { state: "ready" },
      },
    });
    assert.match(out, /<h2>Want more\?<\/h2>/);
    assert.match(out, /data-type="answer">[^]*Compare with the answer/);
    assert.doesNotMatch(out, /Use \+/);
    assert.doesNotMatch(win(), /class="col side"/);
  });

  it("shows no Next when it is not a win", () => {
    const out = html(model({ win: false, next: { title: "x" } }));
    assert.doesNotMatch(out, /data-type="next"|Want more|Run again/);
  });

  it("escapes the next lab's title", () => {
    const out = win({ next: { title: "<script>alert(1)</script>" } });
    assert.doesNotMatch(out, /<script>alert/);
    assert.match(out, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  });

  it("keeps the nonce policy", () => {
    assert.match(win({ next: { title: "x" } }), /default-src 'none'/);
  });

  it("accepts a next message", () => {
    assert.deepEqual(parseStripMessage({ type: "next" }, [], 0), {
      type: "next",
    });
  });
});

describe("the Send a request box", () => {
  const req = (over: Partial<NonNullable<StripModel["request"]>> = {}) =>
    html(
      model({
        request: {
          running: false,
          method: "GET",
          path: "/",
          body: "",
          ...over,
        },
      }),
    );

  it("is not drawn without a request (a function lab)", () => {
    assert.doesNotMatch(html(model()), /<details|Send a request/i);
  });

  it("is a folded box while nothing happens", () => {
    const out = req();
    assert.match(out, /<details class="req"[^>]*>/);
    assert.doesNotMatch(out, /<details[^>]*open/);
    assert.match(out, /<summary>Send a request<\/summary>/);
    assert.match(out, /Your server:[^]*not running/);
    assert.match(out, /data-type="serverStart"[^>]*>Start my server</);
  });

  it("Send is disabled until the server runs; it shows the port and Stop when running", () => {
    assert.match(req(), /<button[^>]*id="send"[^>]*disabled/);
    const on = req({ running: true, listening: true, port: 51034 });
    assert.doesNotMatch(on, /<button[^>]*id="send"[^>]*disabled/);
    assert.match(on, /running on port 51034/);
    assert.match(on, /data-type="serverStop"[^>]*>Stop</);
    assert.match(on, /<details[^>]*open/);
    assert.match(req({ running: true, port: 51034 }), /starting on port 51034/);
  });

  it("what was typed comes back in the fields", () => {
    const out = req({
      running: true,
      listening: true,
      port: 1,
      method: "POST",
      path: '/users?a="1"',
      body: '{"name":"<b>x</b>"}',
    });
    assert.match(out, /<option value="POST" selected>/);
    assert.match(out, /value="\/users\?a=&quot;1&quot;"/);
    assert.match(out, /&lt;b&gt;x&lt;\/b&gt;/);
    assert.doesNotMatch(out, /<b>x<\/b>/);
    // GET hides the body box
    assert.match(req(), /<textarea[^>]*id="body"[^>]*hidden/);
    assert.doesNotMatch(out, /<textarea[^>]*id="body"[^>]*hidden/);
  });

  it("shows a reply as text: a script in it never runs", () => {
    const out = req({
      running: true,
      listening: true,
      port: 1,
      reply: [
        "200 OK · 3 ms",
        "<script>alert(1)</script><img src=x onerror=y>",
      ],
    });
    assert.doesNotMatch(out, /<script>alert|<img src=x/);
    assert.match(out, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.match(out, /200 OK · 3 ms/);
  });

  it("the reply scrolls inside its own box and is brought into view when it arrives", () => {
    const out = req({ reply: ["200 OK"] });
    assert.match(out, /\.reply\{[^}]*max-height:\d+px;overflow:auto/);
    assert.match(out, /scrollIntoView\(\{block:"nearest"\}\)/);
  });

  it("cuts a very long reply and says so", () => {
    const out = req({ reply: ["x".repeat(100_000)] });
    assert.ok(!out.includes("x".repeat(2001)));
    assert.ok(out.includes("x".repeat(2000)));
    assert.match(out, /Showing the first 2000 characters/);
  });

  it("escapes the note", () => {
    const out = req({ note: "<script>n</script>" });
    assert.doesNotMatch(out, /<script>n/);
    assert.match(out, /&lt;script&gt;n/);
    assert.match(out, /<details[^>]*open/);
  });

  it("sends with Ctrl Enter from the box, without running the check", () => {
    const out = req();
    assert.match(out, /ctrlKey/);
    assert.match(out, /stopPropagation/);
    assert.match(out, /type:"send"/);
  });

  it("sends what is typed as it is typed, keeps focus over a redraw, and remembers open or folded", () => {
    const out = req();
    assert.match(out, /addEventListener\("input"/);
    assert.match(out, /getState/);
    assert.match(out, /addEventListener\("toggle"/);
    assert.match(req({ open: false, running: true }), /<details(?![^>]*open)/);
    assert.match(req({ open: true }), /<details[^>]*open/);
  });

  it("an unsendable request becomes a refused message, not nothing", () => {
    assert.deepEqual(
      parseStripMessage({ type: "send", input: { method: "PUT" } }, [], 0),
      { type: "refused" },
    );
    assert.deepEqual(parseStripMessage({ type: "send" }, [], 0), {
      type: "refused",
    });
    assert.deepEqual(
      parseStripMessage(
        {
          type: "draft",
          input: { method: "GET", path: "/a", body: "" },
          open: true,
        },
        [],
        0,
      ),
      {
        type: "draft",
        input: { method: "GET", path: "/a", body: "" },
        open: true,
      },
    );
  });

  it("accepts a send of a valid request only", () => {
    assert.deepEqual(
      parseStripMessage(
        { type: "send", input: { method: "POST", path: "/a", body: "b" } },
        [],
        0,
      ),
      { type: "send", input: { method: "POST", path: "/a", body: "b" } },
    );
    assert.deepEqual(parseStripMessage({ type: "serverStart" }, [], 0), {
      type: "serverStart",
    });
    assert.deepEqual(parseStripMessage({ type: "serverStop" }, [], 0), {
      type: "serverStop",
    });
    for (const input of [
      { method: "PUT", path: "/", body: "" },
      { method: "GET", path: "http://evil.example/", body: "" },
      { method: "GET", path: "evil", body: "" },
      null,
      "x",
    ])
      assert.deepEqual(parseStripMessage({ type: "send", input }, [], 0), {
        type: "refused",
      });
    assert.deepEqual(parseStripMessage({ type: "send" }, [], 0), {
      type: "refused",
    });
    assert.equal(
      parseStripMessage({ type: "draft", input: 1 }, [], 0),
      undefined,
    );
  });
});

describe("Ask about this check", () => {
  const withAsk = (ask: StripModel["ask"], over: Partial<StripModel> = {}) =>
    html(model({ ask, ...over }));
  const folded = { canAsk: true, open: false, text: "" };
  it("is a row under Help only when the model can ask", () => {
    const out = withAsk(folded);
    assert.match(
      out,
      /<button class="row" data-type="ask">[^]*Ask the class about this/,
    );
    assert.doesNotMatch(out, /<textarea[^>]*id="askText"/);
    assert.doesNotMatch(html(model()), /Ask the class about this/);
    assert.doesNotMatch(
      withAsk({ ...folded, canAsk: false }),
      /Ask the class about this/,
    );
  });
  it("open shows the post to edit, Post, Cancel and who sees it", () => {
    const out = withAsk({ canAsk: true, open: true, text: "# T\n\nbody" });
    assert.match(out, /Ask the lesson discussion/);
    assert.match(out, /Your post \(you can edit it\)/);
    assert.match(out, /<textarea[^>]*id="askText"[^>]*>[^<]*# T/);
    assert.match(out, /data-type="askSend"[^>]*>Post to the discussion/);
    assert.match(out, /data-type="askDiscard"[^>]*>Cancel/);
    assert.match(out, />Who sees it</);
    assert.match(
      out,
      /Everyone in this course who opens the lesson's discussion\./,
    );
    assert.doesNotMatch(out, /Run &amp; check/);
  });
  it("sending disables Post; an error shows", () => {
    const out = withAsk({
      canAsk: true,
      open: true,
      text: "x",
      busy: true,
      error: "You switched accounts. Your draft was not sent.",
    });
    assert.match(out, /<button[^>]*data-type="askSend"[^>]*disabled/);
    assert.match(out, /You switched accounts\. Your draft was not sent\./);
  });
  it("posted says so and offers Open it and Done", () => {
    const out = withAsk({
      canAsk: true,
      open: true,
      text: "x",
      posted: { threadId: "th1" },
    });
    assert.match(out, /Posted on the lesson's discussion\./);
    assert.match(out, /data-type="askOpen"[^>]*>Open it/);
    assert.match(out, /data-type="askDiscard"[^>]*>Done/);
    assert.doesNotMatch(out, /<textarea/);
  });
  it("the post box is read-only while posting", () => {
    assert.match(
      withAsk({ canAsk: true, open: true, text: "x", busy: true }),
      /<textarea[^>]*readonly/,
    );
    assert.doesNotMatch(
      withAsk({ canAsk: true, open: true, text: "x" }),
      /<textarea[^>]*readonly/,
    );
  });
  it("leaving the box sends the pending text at once", () => {
    assert.match(
      withAsk({ canAsk: true, open: true, text: "x" }),
      /addEventListener\("blur"/,
    );
  });
  it("escapes the post and the error", () => {
    const out = withAsk({
      canAsk: true,
      open: true,
      text: "<script>x</script>",
      error: "<img onerror=1>",
    });
    assert.doesNotMatch(out, /<script>x/);
    assert.doesNotMatch(out, /<img onerror/);
    assert.match(out, /&lt;script&gt;x/);
  });
  it("keeps the nonce and CSP", () => {
    const out = withAsk({ canAsk: true, open: true, text: "x" });
    assert.match(out, /default-src 'none'/);
    assert.equal((out.match(/<script nonce="N0NCE">/g) ?? []).length, 1);
  });
  it("the page sends the draft on input and restores the caret", () => {
    const out = withAsk({ canAsk: true, open: true, text: "x" });
    assert.match(out, /type:"askText"/);
    assert.match(out, /setSelectionRange/);
  });
  it("the five messages parse; a hostile one does not", () => {
    for (const type of ["ask", "askSend", "askDiscard", "askOpen"])
      assert.deepEqual(parseStripMessage({ type }, [], 0), { type });
    assert.deepEqual(
      parseStripMessage({ type: "askText", text: "hi" }, [], 0),
      {
        type: "askText",
        text: "hi",
      },
    );
    assert.equal(
      parseStripMessage({ type: "askText", text: 5 }, [], 0),
      undefined,
    );
    assert.equal(
      parseStripMessage({ type: "askText", text: "x".repeat(30_001) }, [], 0),
      undefined,
    );
  });
});
