import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { CheckReport, CheckResult } from "@veolms/code-checker";

import type { Attempt, AttemptStatus } from "../attempts.ts";
import {
  attemptItem,
  emptyHtml,
  labHtml,
  plainTask,
  type LabModel,
} from "../lab-html.ts";

const ago = (minutes: number) =>
  new Date(Date.now() - minutes * 60_000).toISOString();
const results = (passed: number, total: number): CheckResult[] =>
  Array.from({ length: total }, (_, i) => ({
    id: `t${i}`,
    name: `Check ${i + 1}`,
    hidden: false,
    passed: i < passed,
    ms: 1,
    call: `add(${i}, 1)`,
    expected: `${i + 1}`,
    actual: i < passed ? `${i + 1}` : "0",
  }));
const report = (passed: number, total: number): CheckReport => ({
  durationMs: 1,
  results: results(passed, total),
});
const attempt = (
  status: AttemptStatus,
  passed = 2,
  total = 5,
): LabModel["attempts"][number] => ({
  n: 1,
  at: ago(5),
  passed,
  total,
  status,
  results: results(passed, total),
});
const server = (passed: number, total: number): Attempt["server"] => ({
  passed,
  total,
  nodeVersion: null,
  results: results(passed, total),
});
const run = (
  r: CheckReport = report(2, 5),
  over: Record<string, unknown> = {},
) =>
  ({
    phase: "finished",
    attempt: { n: 1 } as Attempt,
    report: r,
    status: "waiting",
    folder: "/lab",
    entry: "index.js",
    files: ["index.js", "helper.js"],
    entryLine: 8,
    showHiddenInputs: false,
    ...over,
  }) as LabModel["state"];
/** A run every check of which passed, as far as the server got with it. */
const passedRun = (status: AttemptStatus = "confirmed", n = 5) =>
  run(report(n, n), {
    status,
    ...(status === "confirmed" && { server: server(n, n) }),
  });

const lab = (assignmentId: string, title = "Count the letters") => ({
  lessonId: "l1",
  assignmentId,
  title,
  done: false,
  here: false,
  online: false,
});
const model = (over: Partial<LabModel> = {}): LabModel => ({
  title: "Add two numbers",
  task: "Return the sum.",
  kind: "function",
  state: { phase: "idle" },
  checks: ["One", "Two", "Three", "Four", "Five"],
  attempts: [],
  mac: false,
  barShown: true,
  place: { n: 3, total: 6, prev: lab("a2"), next: lab("a4") },
  ...over,
});
const html = (over: Partial<LabModel> = {}) => labHtml(model(over));
/** The button that carries `attrs`, with what is inside it. */
const button = (out: string, attrs: string) =>
  new RegExp(`<button[^>]*${attrs}[^>]*>[^]*?</button>`).exec(out)?.[0] ?? "";
const textOf = (markup: string) => markup.replace(/<[^>]*>/g, "").trim();
/** The results box only. */
const low = (out: string) => out.slice(out.indexOf('id="low"'));
/** What one check shows once it is picked. */
const look = (out: string, i: number) =>
  new RegExp(
    `data-look="${i}"(?: hidden)?>([^]*?)</div>(?:<div class="look"|<div><button|</div>)`,
  ).exec(out)![1]!;
const hints = { hints: [{ n: 1, body: "Use +." }] };
const idleRequest = {
  lab: { kind: "server" } as const,
  running: false,
  method: "GET" as const,
  path: "/",
  body: "",
};

describe("lab html: the header", () => {
  it("says where the lab is and shows the task whole", () => {
    const out = html({ task: "- one\n- two\n- three" });
    assert.match(out, /<h1 title="Add two numbers">Add two numbers<\/h1>/);
    assert.match(out, /<p>Lab 3 of 6<\/p>/);
    assert.match(out, /<li>three<\/li>/);
    assert.doesNotMatch(out, /data-type="task"/);
    assert.doesNotMatch(html({ place: undefined }), /Lab \d/);
  });

  it("the labs-list button is an icon with no word, named for what it does", () => {
    for (const [barShown, name] of [
      [true, "Hide my labs"],
      [false, "Show my labs"],
    ] as const) {
      const out = button(html({ barShown }), 'data-type="labs"');
      assert.match(out, /class="btn icon"/);
      assert.ok(out.includes(`aria-label="${name}" title="${name}"`), out);
      assert.match(out, /<svg/);
      assert.equal(textOf(out), "");
    }
  });

  it("Previous and Next are icons, disabled at the ends", () => {
    const out = html();
    for (const [type, name] of [
      ["prev", "Previous lab"],
      ["next", "Next lab"],
    ] as const) {
      const b = button(out, `data-type="${type}"`);
      assert.ok(b.includes(`aria-label="${name}"`), b);
      assert.equal(textOf(b), "");
      assert.doesNotMatch(b, /disabled/);
    }
    const ends = html({ place: { n: 1, total: 1 } });
    assert.match(button(ends, 'data-type="prev"'), /disabled/);
    assert.match(button(ends, 'data-type="next"'), /disabled/);
  });

  it("has a tab for Task, Help, My tries, and one to try the code, named for the lab", () => {
    const tabs = (out: string) =>
      [...out.matchAll(/data-tab="(\w+)" aria-pressed="(\w+)">([^<]*)</g)].map(
        (m) => `${m[1]} ${m[2]} ${m[3]}`,
      );
    assert.deepEqual(tabs(html()), [
      "task true Task",
      "help false Help",
      "tries false My tries",
    ]);
    assert.deepEqual(
      tabs(html({ kind: "node", request: idleRequest })).at(-1),
      "server false Send request",
    );
    for (const [lab, words] of [
      [
        {
          kind: "request",
          fn: "f",
          key: "path",
          method: "GET",
          path: "/",
          body: false,
        },
        "Send request",
      ],
      [{ kind: "call", example: "f()" }, "Try it"],
      [{ kind: "program", example: "node index.js" }, "Try it"],
    ] as const)
      assert.equal(
        tabs(html({ request: { ...idleRequest, lab } })).at(-1),
        `server false ${words}`,
      );
  });

  it("one tip at most, below the results so it moves nothing, with its close button", () => {
    assert.doesNotMatch(html(), /tipClose/);
    const out = html({ tip: { id: "run", text: "Press <Run>." } });
    assert.match(out, /Press &lt;Run&gt;\./);
    assert.match(
      button(out, 'data-type="tipClose"'),
      /aria-label="Close this tip"/,
    );
    assert.ok(out.indexOf("tipClose") > out.indexOf('data-pane="results"'));
  });

  it("nothing sets a style, and every value is text", () => {
    const out = html({
      title: "<b>t</b>",
      state: run(report(2, 5)),
      tip: { id: "run", text: "<em>" },
      help: hints,
    });
    assert.doesNotMatch(out, /style="|<b>t|<em>|<script|https?:/);
  });
});

describe("lab html: run", () => {
  it('"Run" says its keys, Cmd on a Mac', () => {
    const b = button(html(), 'data-type="run"');
    assert.match(b, /id="run"/);
    assert.equal(textOf(b), "RunCtrl + Enter");
    assert.equal(
      textOf(button(html({ mac: true }), 'data-type="run"')),
      "RunCmd + Enter",
    );
  });

  it("offers Hint only when the lab has hints, and it opens Help", () => {
    assert.doesNotMatch(html(), />Hint</);
    assert.doesNotMatch(html({ help: { hints: [] } }), />Hint</);
    assert.match(
      button(html({ help: hints }), 'class="btn tall" data-tab="help"'),
      /<span>Hint<\/span>/,
    );
  });

  it("before any try says how many checks there are to pass", () => {
    const out = low(html());
    assert.match(out, /<h2 class="t">5 checks to pass<\/h2>/);
    assert.equal(out.match(/class="chk wait"/g)?.length, 5);
    assert.match(out, /class="checks two">/);
    assert.match(low(html({ checks: ["One"] })), /1 check to pass/);
    assert.doesNotMatch(low(html({ checks: [] })), /to pass/);
  });

  it("while running says so, and Run waits", () => {
    const out = html({ state: { phase: "running", done: 2, total: 5 } });
    assert.match(out, /<h2 class="t">Checking your code…<\/h2>/);
    assert.match(button(out, 'data-type="run"'), /disabled/);
    assert.match(out, /class="checks two busy">/);
    assert.equal(out.match(/class="chk wait"/g)?.length, 5);
    assert.doesNotMatch(out, /code printed/);
  });

  it("a stopped run shows its message, its link and Run", () => {
    const out = html({
      state: {
        phase: "stopped",
        message: "Node.js is <missing>.",
        link: { label: "Download Node.js", url: "https://nodejs.org" },
      },
    });
    assert.match(out, /Node\.js is &lt;missing&gt;\./);
    assert.match(out, /data-type="link">Download Node\.js</);
    assert.doesNotMatch(out, /nodejs\.org|checks passed|to pass/);
    assert.doesNotMatch(button(out, 'data-type="run"'), /disabled/);
  });

  it("has what the learner's code printed in one closed line, as text, only when it printed something", () => {
    for (const r of [report(2, 5), report(5, 5)]) {
      assert.match(
        html({ state: run(r, { printed: "Hello <b>" }) }),
        /data-open="printed" aria-expanded="false"><span>What your code printed<\/span>.*?<\/button><div hidden><div class="out printed">Hello &lt;b&gt;</,
      );
      assert.doesNotMatch(html({ state: run(r) }), /code printed/);
    }
  });
});

describe("lab html: failed", () => {
  it("the checks keep their place and order; only the first failing one shows its values", () => {
    const names = (out: string) =>
      [...out.matchAll(/(?:<\/span>|<span>)(Check \d)</g)].map((m) => m[1]);
    const checks = [1, 2, 3, 4, 5].map((n) => `Check ${n}`);
    const out = low(html({ state: run(), help: hints }));
    // The heading and the list are the same before and after a run.
    for (const drawn of [low(html({ checks })), out])
      assert.match(
        drawn,
        /<div class="col"><h2 class="t">[^<]*<\/h2><div class="checks two">/,
      );
    assert.match(out, /<h2 class="t">2 of 5 checks passed<\/h2>/);
    assert.deepEqual(names(low(html({ checks }))), checks);
    assert.deepEqual(names(out), checks);
    assert.match(out, /<span class="sr">Passed: <\/span>Check 1/);
    assert.match(out, /<span class="sr">Failed: <\/span>Check 4/);
    assert.deepEqual(
      [...out.matchAll(/data-pick="(\d)" aria-pressed="true"/g)].map(
        (m) => m[1],
      ),
      ["2"],
    );
    assert.deepEqual(
      [...out.matchAll(/data-look="(\d)">/g)].map((m) => m[1]),
      ["2"],
    );
    assert.doesNotMatch(out, /Lab passed|class="card"|class="bits|Get a hint/);
  });

  it("says what it should be and what it got first, then what was called", () => {
    const shown = look(low(html({ state: run() })), 2);
    assert.match(
      shown,
      /^<dl class="vals"><div class="want"><dt>Should return<\/dt><dd><div class="ln x">3<\/div><\/dd><\/div><div class="got"><dt>You returned<\/dt><dd><div class="ln x">0<\/div><\/dd><\/div><div><dt>We called<\/dt><dd><div class="ln">add\(2, 1\)<\/div>/,
    );
    assert.doesNotMatch(shown, /Expected 3/);
    assert.match(shown, /data-type="jump" data-n="2"[^]*Show line 8</);
  });

  it("every other check has its own values and line, not on screen until picked", () => {
    const out = low(html({ state: run() }));
    assert.match(out, /data-look="3" hidden>/);
    const failed = look(out, 3);
    assert.match(failed, /add\(3, 1\)[^]*data-type="jump" data-n="3"/);
    assert.match(failed, />4<\/div>[^]*>0<\/div>/);
    // Passed: what it got is what it should be, so it is said once.
    const passed = look(out, 0);
    assert.match(passed, /Should return[^]*We called/);
    assert.doesNotMatch(passed, /You returned|data-type="jump"/);
  });

  it("names the other file a line is in", () => {
    const r = report(2, 3);
    r.results[2] = { ...r.results[2]!, file: "helper.js", line: 7 };
    assert.match(html({ state: run(r) }), /Show line 7 of helper\.js</);
  });

  it("a Node lab's words fit any value its checks look at", () => {
    const out = html({ kind: "node", state: run() });
    assert.match(out, /We sent<\/dt>[^]*Should be<\/dt>[^]*You got</);
    assert.doesNotMatch(out, /We called|You returned/);
  });

  it("a wrong reply is laid out line by line, with only the wrong line marked", () => {
    const r = report(0, 1);
    r.results[0] = {
      id: "t",
      name: "wrong path gives 404",
      hidden: false,
      passed: false,
      ms: 1,
      message:
        'Expected {"status":404,"body":"<b>"}, got {"status":404,"body":"Not foun"}.',
    };
    const out = low(html({ kind: "node", state: run(r) }));
    assert.match(
      out,
      /<dl class="vals tall two"><div class="want"><dt>Should be<\/dt>/,
    );
    assert.match(
      out,
      /<div class="ln">  <span class="key">&quot;status&quot;<\/span>: 404,<\/div><div class="ln x">  <span class="key">&quot;body&quot;<\/span>: &quot;&lt;b&gt;&quot;<\/div>/,
    );
    assert.equal(out.match(/class="ln x"/g)?.length, 2);
    assert.doesNotMatch(out, /Expected/);
  });

  it("a failure with only a message shows that message", () => {
    const r: CheckReport = {
      durationMs: 1,
      results: [
        {
          id: "t",
          name: "Starts",
          hidden: false,
          passed: false,
          ms: 1,
          message: "Your server stopped.",
        },
      ],
    };
    const out = low(
      html({ kind: "node", state: run(r, { entryLine: undefined }) }),
    );
    assert.match(out, /<p>Your server stopped<\/p>/);
    assert.doesNotMatch(out, /<dl|We sent|Show line/);
  });

  it("nothing given back says so", () => {
    const r = report(0, 1);
    delete r.results[0]!.actual;
    assert.match(
      html({ state: run(r) }),
      /You returned<\/dt><dd><div class="ln x">nothing</,
    );
  });

  it("a hidden check shows today's sentence and no values", () => {
    const r: CheckReport = {
      durationMs: 1,
      results: results(0, 2).map((x) => ({ ...x, hidden: true })),
    };
    const out = low(html({ state: run(r) }));
    assert.equal(
      out.match(/This check is hidden, so its details are not shown\./g)
        ?.length,
      2,
    );
    assert.doesNotMatch(out, /<dl|add\(|We called/);
  });

  it("a very long or odd value stays text, cut, in its own box", () => {
    const r = report(0, 1);
    r.results[0]!.expected = `<script>alert(1)</script>\n${"x".repeat(50_000)}`;
    const out = html({ state: run(r) });
    assert.doesNotMatch(out, /<script/);
    assert.match(
      out,
      /Should return<\/dt><dd><div class="ln x">&lt;script&gt;alert\(1\)/,
    );
    assert.match(out, /x \(cut\)<\/div>/);
    assert.ok(!out.includes("x".repeat(2000)));
  });

  it("says plainly how far the server's check got", () => {
    const said = (status: AttemptStatus, over: Partial<LabModel> = {}) =>
      low(html({ state: run(report(2, 5), { status }), ...over }));
    assert.match(said("waiting"), /Waiting to send\./);
    assert.match(said("checking"), /ProCodrr is checking…|is checking…/);
    assert.match(said("not-checked"), /could not check this try/);
    assert.match(
      said("not-checked", { signedOut: true, displayName: "VeoLMS" }),
      /Sign in to VeoLMS to have this checked there\./,
    );
    assert.doesNotMatch(said("confirmed"), /class="note"/);
  });

  it("after a disagreement the rows are the server's, and a pruned result keeps its score", () => {
    const different = (r: Attempt["server"]) =>
      low(
        html({
          state: run(report(4, 4), {
            status: "different",
            server: r,
            localNode: "v24.0.0",
          }),
          displayName: "ProCodrr",
        }),
      );
    const out = different({ ...server(3, 4)!, nodeVersion: "22.1.0" });
    assert.match(out, /3 of 4 checks passed/);
    assert.match(out, /ProCodrr got a different result/);
    assert.match(
      out,
      /Node\.js v24\.0\.0 on your computer gave a different result from ProCodrr&#39;s \(v22\.1\.0\)\./,
    );
    const pruned = different({
      passed: 3,
      total: 5,
      nodeVersion: null,
      results: [],
    });
    assert.match(pruned, /3 of 5 checks passed/);
    assert.doesNotMatch(pruned, /class="chk|class="card"|Lab passed/);
  });
});

describe("lab html: passed", () => {
  it('says "Lab passed", offers the next lab and Run again', () => {
    const out = html({
      state: passedRun(),
      help: hints,
      next: { courseId: "c", lab: lab("a4", "Count <letters>") },
    });
    assert.match(out, /<h2 class="t">Lab passed<\/h2>/);
    assert.match(
      button(out, 'data-type="continue"'),
      /<span>Next: Count &lt;letters&gt;<\/span>/,
    );
    const again = button(out, 'data-type="run"');
    assert.match(again, /id="run"/);
    assert.equal(textOf(again), "Run again");
    assert.doesNotMatch(out, />Hint<|Get a hint|class="card"/);
    assert.equal(low(out).match(/class="sr">Passed: /g)?.length, 5);
  });

  it("says when nothing is left, for every lab or for those in VS Code", () => {
    const all = html({ state: passedRun(), allDone: "all" });
    assert.match(all, /You passed every lab<\/p>/);
    assert.match(all, />Run again</);
    assert.match(
      html({ state: passedRun(), allDone: "here" }),
      /You passed every lab you can do in VS Code<\/p>/,
    );
    const neither = button(html({ state: passedRun() }), 'data-type="run"');
    assert.match(neither, /class="big"/);
    assert.match(neither, /<span>Run again<\/span>/);
  });

  it('says where the pass is, never "saved" before the server confirmed it', () => {
    const line = (status: AttemptStatus, over: Partial<LabModel> = {}) =>
      /<h2 class="t">Lab passed<\/h2><div class="checks two">.*?<\/div><p class="sec">([^<]*)<\/p>/.exec(
        html({
          state: passedRun(status),
          displayName: "ProCodrr",
          ...over,
        }),
      )?.[1];
    assert.equal(
      line("confirmed"),
      "All 5 checks passed. It is saved to your course.",
    );
    assert.equal(
      line("waiting"),
      "Passed on your computer. It goes up when you are back online.",
    );
    assert.equal(
      line("not-checked", { signedOut: true }),
      "Passed on your computer. Sign in to save it.",
    );
    for (const status of ["checking", "waiting", "not-checked"] as const)
      assert.doesNotMatch(
        html({ state: passedRun(status), signedOut: true }),
        /saved to your course/,
      );
    // Signed in and not checked is not a pass yet; a confirmed one says nothing more.
    assert.equal(line("not-checked"), undefined);
    assert.match(
      html({ state: passedRun("not-checked") }),
      /5 of 5 checks passed[^]*could not check this try/,
    );
    assert.equal(
      /<p class="sec">([^<]*)<\/p>/.exec(
        low(html({ state: passedRun("confirmed", 1) })),
      )?.[1],
      "The check passed. It is saved to your course.",
    );
  });

  it("a different result is never called passed or saved", () => {
    const out = html({
      state: run(report(5, 5), { status: "different", server: server(4, 5) }),
    });
    assert.match(out, /got a different result/);
    assert.doesNotMatch(
      out,
      /Lab passed|saved to your course|data-type="continue"/,
    );
  });
});

describe("lab html: after a reload", () => {
  it("marks the checks as passed only when all of them were", () => {
    const green = (passed: number) =>
      low(html({ attempts: [attempt("waiting", passed)] })).match(
        /<svg class="pass"/g,
      )?.length ?? 0;
    assert.deepEqual([green(5), green(4)], [5, 0]);
  });

  it("shows the newest try's count and status, not the checks to pass", () => {
    const out = low(html({ attempts: [attempt("waiting")] }));
    assert.match(out, /2 of 5 checks passed/);
    assert.match(out, /Waiting to send\./);
    assert.match(out, /This is from last time\. Press Run/);
    // The checks keep their place, unmarked: how each one went is not known any more.
    assert.equal(out.match(/class="chk wait"/g)?.length, 5);
    assert.doesNotMatch(out, /to pass|data-pick|Lab passed|code printed/);
    // The server's count once it has answered; a restored copy on top is not a try.
    const answered = low(
      html({
        attempts: [
          { ...attempt("local", 5, 5), n: 3 },
          { ...attempt("different", 5, 5), server: server(4, 5) },
        ],
      }),
    );
    assert.match(answered, /4 of 5 checks passed/);
    assert.match(answered, /got a different result/);
    const confirmed = low(html({ attempts: [attempt("confirmed", 5, 5)] }));
    assert.match(confirmed, /5 of 5 checks passed/);
    assert.doesNotMatch(confirmed, /class="note"|saved/);
    assert.match(
      low(html({ attempts: [attempt("local", 5, 5)] })),
      /5 checks to pass/,
    );
  });
});

describe("lab html: no lab open", () => {
  it("offers to continue, and to show the labs when they are hidden", () => {
    const shown = emptyHtml({ title: "Say <hello>" }, true);
    assert.match(shown, /<h2 class="t">Ready for a lab\?<\/h2>/);
    assert.match(
      button(shown, 'data-type="continue"'),
      /<span>Continue: Say &lt;hello&gt;<\/span>/,
    );
    assert.doesNotMatch(shown, /Show my labs|Pick a lab/);
    assert.match(
      button(emptyHtml({ title: "x" }, false), 'data-type="labs"'),
      /<span>Show my labs<\/span>/,
    );
  });

  it('with nothing to continue says "Pick a lab on the left."', () => {
    const out = emptyHtml(undefined, true);
    assert.match(out, /<p>Pick a lab on the left\.<\/p>/);
    assert.doesNotMatch(out, /<button/);
  });
});

/** One pane of the task box. */
const pane = (out: string, name: string) => {
  const from = out.indexOf(`data-pane="${name}"`);
  const next = out.indexOf("data-pane=", from + 10);
  return out.slice(from, next < 0 ? out.indexOf('class="sash"') : next);
};

describe("lab html: Help", () => {
  const help = (
    over: Partial<NonNullable<LabModel["help"]>> = {},
    more: Partial<LabModel> = {},
  ) => pane(html({ help: { hints: [], ...over }, ...more }), "help");

  it("an open hint that was not fetched says so, with no text", () => {
    const out = help({ hints: [{ n: 2, waiting: true }] });
    assert.match(out, /Hint 2 \(not loaded yet\)/);
    assert.doesNotMatch(out, /opens after|hint-card/);
  });

  it("open hints are cards, locked ones say what opens them", () => {
    const out = help({
      hints: [
        { n: 1, body: "Use **<b>** and `a + b`." },
        { n: 2, left: 1, counted: true },
        { n: 3, left: 3, counted: true },
      ],
    });
    assert.match(out, /<h2 class="t">Stuck\? Start with a hint<\/h2>/);
    assert.equal(out.match(/class="card hint-card"/g)?.length, 1);
    assert.match(
      out,
      /<b>Hint 1<\/b><p class="sec pre">Use &lt;b&gt; and a \+ b\.<\/p>/,
    );
    assert.match(out, /Hint 2 opens after 1 more try</);
    assert.match(out, /Hint 3 opens after 3 more tries</);
    assert.match(
      help({ hints: [{ n: 1, left: 1 }] }),
      /A hint opens after 1 wrong try</,
    );
  });

  it("a lab without hints says so", () => {
    assert.match(help(), /This lab has no hints\./);
    // Not known yet (the checks have not been read) is not "no hints".
    assert.doesNotMatch(pane(html(), "help"), /no hints/);
  });

  it("the answer button follows its state, word for word", () => {
    const ready = button(
      help({ answer: { state: "ready" } }),
      'data-type="answer"',
    );
    assert.equal(textOf(ready), "See the answer beside your code");
    assert.equal(
      textOf(
        button(
          help({ answer: { state: "ready" } }, { state: passedRun() }),
          'data-type="answer"',
        ),
      ),
      "Compare with the answer",
    );
    const offline = help({ answer: { state: "offline" } });
    assert.match(offline, /See the answer \(needs the internet\)/);
    assert.doesNotMatch(offline, /data-type="answer"/);
    const locked = help({
      answer: { state: "locked", reason: "The answer opens when you pass." },
    });
    assert.match(locked, /<span>The answer opens when you pass<\/span>/);
    assert.doesNotMatch(locked, /data-type="answer"/);
    assert.doesNotMatch(help({ answer: { state: "none" } }), /answer/i);
  });

  it("says why a click did nothing, beside Run where every tab shows it", () => {
    const out = html({ help: { hints: [], note: "That <file> is gone." } });
    assert.match(out, /<p class="note why">That &lt;file&gt; is gone\.<\/p>/);
    assert.ok(out.indexOf("note why") > out.indexOf('class="sash"'));
    assert.ok(out.indexOf("note why") < out.indexOf('id="low"'));
  });

  it('offers "Ask the class" only after a failing check', () => {
    const asking = (canAsk: boolean) =>
      help({}, { ask: { canAsk, open: false, text: "" } });
    assert.match(
      button(asking(true), 'data-type="ask"'),
      /<span>Ask the class about this<\/span>/,
    );
    assert.doesNotMatch(asking(false), /Ask the class/);
  });
});

describe("lab html: Clues from your class", () => {
  const clues: NonNullable<LabModel["clues"]> = {
    state: "ready",
    list: [],
    more: false,
    signedOut: false,
    canClue: true,
    canAsk: true,
  };
  it("stand below the hints and the answer, in place of the one question button", () => {
    const out = html({
      help: { ...hints, answer: { state: "locked", reason: "Not yet." } },
      clues,
      ask: { canAsk: true, open: false, text: "" },
    });
    const order = ["Hint 1", "Not yet", "Clues from your class"].map((w) =>
      out.indexOf(w),
    );
    assert.ok(order.every((at, i) => at > (order[i - 1] ?? 0)));
    assert.doesNotMatch(out, /Ask the class about this/);
    // The clues are there, so an empty tab needs no excuse.
    assert.doesNotMatch(
      html({ help: { hints: [] }, clues }),
      /This lab has no hints/,
    );
  });

  it("the page to share one has its own words, and says where it also shows", () => {
    const page = (over: object = {}) =>
      html({
        displayName: "ProCodrr",
        clues,
        ask: {
          canAsk: false,
          kind: "clue",
          open: true,
          text: "",
          files: ["index.js"],
          code: false,
          ...over,
        },
      });
    const out = page();
    assert.match(out, /<h2 class="t">Share a clue<\/h2>/);
    assert.match(out, /Leave the last step for them to find\./);
    assert.match(out, /also shows in this lesson's discussion on ProCodrr\./);
    assert.match(
      out,
      /id="askCode">.*?index\.js\. In VS Code it stays covered until someone opens it\./,
    );
    assert.equal(textOf(button(out, 'data-type="askSend"')), "Share it");
    assert.match(page({ kind: "question" }), /<h2 class="t">Ask a question</);
  });
});

describe("lab html: Ask the class", () => {
  const asking = (over: Partial<NonNullable<LabModel["ask"]>> = {}) =>
    html({
      kind: "node",
      ask: {
        canAsk: true,
        open: true,
        text: "Why <this>?\nx",
        row: { name: "GET <ok>", passed: false, want: "200", got: "404" },
        files: ["index.js", "a&b.js"],
        code: true,
        ...over,
      },
    });

  it("has the page to itself: the question first, then what goes along", () => {
    const out = asking();
    assert.doesNotMatch(out, /id="stack"|id="run"/);
    assert.match(out, /Everyone in this course can read your question/);
    assert.match(
      out,
      /<textarea[^>]*id="askText" maxlength="5000"[^>]*>Why &lt;this&gt;\?\nx<\/textarea>/,
    );
    assert.equal(
      textOf(button(out, 'data-type="askSend"')),
      "Post to the class",
    );
    assert.equal(
      textOf(button(out, 'data-type="askClose"')),
      "Back to the lab",
    );
    assert.ok(out.indexOf("askText") < out.indexOf("Added below"));
    assert.match(out, /GET &lt;ok&gt;[^]*Should be[^]*200[^]*You got[^]*404/);
    assert.match(out, /id="askCode" checked>[^]*index\.js, a&amp;b\.js/);
    assert.doesNotMatch(out, /readonly|role="alert"|\*\*|```/);
  });

  it("the code can be left out, and is not offered when it could not be read", () => {
    assert.match(asking({ code: false }), /id="askCode">/);
    assert.doesNotMatch(asking({ files: [] }), /askCode/);
  });

  it("while posting it waits; an error, such as another account, is told", () => {
    const busy = asking({ busy: true });
    assert.match(busy, /<textarea[^>]* readonly>/);
    assert.match(button(busy, 'data-type="askSend"'), /disabled[^]*Posting…/);
    const failed = asking({ error: "You are signed in <as another>." });
    assert.match(
      failed,
      /role="alert">You are signed in &lt;as another&gt;\.</,
    );
    assert.match(failed, /x<\/textarea>/);
  });

  it("once posted it shows the words, and where to see them", () => {
    const out = asking({ posted: { threadId: "t" } });
    assert.match(out, /Your question is posted/);
    assert.match(out, /Why &lt;this&gt;\?/);
    assert.equal(
      textOf(button(out, 'data-type="askOpen"')),
      "See it on the website",
    );
    assert.match(out, /Answers come on this lesson's discussion/);
    assert.match(
      asking({ posted: { threadId: "t", assignmentId: "Q" } }),
      /Answers come on this problem's discussion/,
    );
    assert.equal(
      textOf(button(out, 'data-type="askClose"')),
      "Back to the lab",
    );
    assert.doesNotMatch(out, /<textarea|askSend/);
  });
});

describe("lab html: My tries", () => {
  const tries = (over: Partial<LabModel> = {}) =>
    pane(
      html({
        attempts: [
          { ...attempt("waiting", 5, 5), n: 3, at: ago(2) },
          { ...attempt("confirmed", 2, 5), n: 2, at: ago(90) },
          { ...attempt("local", 2, 5), n: 1, at: ago(180) },
        ],
        ...over,
      }),
      "tries",
    );
  /** One try: its row and what it opens to. */
  const one = (out: string, n: number) => {
    const from = out.indexOf(`data-open="try-${n}"`);
    const next = out.indexOf('data-open="try-', from + 10);
    return out.slice(from, next < 0 ? undefined : next);
  };

  it("lists them newest first, with time, count and how far the check got", () => {
    const out = tries();
    assert.deepEqual(
      [...out.matchAll(/<b>Try (\d)<\/b><small>([^<]*)<\/small>/g)].map(
        (m) => `${m[1]}: ${m[2]}`,
      ),
      [
        "3: 2 min ago, waiting",
        "2: 1 h ago, saved",
        "1: 3 h ago, copy of your code",
      ],
    );
    assert.match(one(out, 3), /5 of 5 passed/);
    assert.match(one(out, 2), /2 of 5 passed/);
    // A pass the server has not confirmed does not look like a pass.
    const row = (o: string, n: number) => one(o, n).split("</button>")[0]!;
    assert.doesNotMatch(row(out, 3), /class="pass"/);
    assert.match(row(out, 2), /class="fail"/);
    assert.match(
      row(tries({ attempts: [attempt("confirmed", 5, 5)] }), 1),
      /class="pass"/,
    );
  });

  it("a kept copy of the code is not a run: no score and no checks", () => {
    const out = one(tries(), 1);
    assert.match(out, /copy of your code/);
    assert.doesNotMatch(out, /passed|Check 1/);
    assert.match(out, /data-type="compare" data-n="1"/);
  });

  it("an open row lists its checks and compares with the code now", () => {
    const out = one(tries(), 2);
    assert.match(out, /^data-open="try-2" aria-expanded="false">/);
    assert.match(out, /<div class="more" hidden>/);
    assert.equal(out.match(/class="chk"/g)?.length, 5);
    assert.match(out, /<span class="sr">Failed: <\/span>Check 4/);
    assert.equal(
      textOf(button(out, 'data-type="compare" data-n="2"')),
      "Compare with my code",
    );
    assert.doesNotMatch(out, /restore|data-type="back"/);
  });

  it("while comparing, that row is open, with the way back in it", () => {
    const over = {
      viewing: 2,
      compare: { with: "try" as const, sides: true },
    };
    const out = tries(over);
    const looked = one(out, 2);
    assert.match(looked, /^data-open="try-2" aria-expanded="true">/);
    assert.equal(
      textOf(button(looked, 'data-type="restore" data-n="2"')),
      "Use this code again",
    );
    assert.doesNotMatch(looked, /data-type="compare"/);
    assert.match(looked, /data-type="back"/);
    assert.doesNotMatch(one(out, 3), /data-type="back"/);
    assert.doesNotMatch(one(out, 3), /data-type="restore"/);
    // Back at the code, the same row can show the two together again.
    assert.match(one(tries({ viewing: 2 }), 2), /data-type="compare"/);
  });

  it("hidden checks of an old try show no values", () => {
    const hidden = {
      ...attempt("confirmed", 0, 1),
      results: results(0, 1).map((r) => ({ ...r, hidden: true })),
    };
    assert.doesNotMatch(tries({ attempts: [hidden] }), /add\(/);
  });

  it("with none says so", () => {
    assert.match(
      tries({ attempts: [] }),
      /No tries yet\. Press Run, and each try is kept here\./,
    );
  });
});

describe("lab html: looking at the answer or an old try", () => {
  const ready = { hints: [], answer: { state: "ready" as const } };
  const help = (compare?: LabModel["compare"]) =>
    pane(html({ compare, help: ready }), "help");

  it("the answer's own place has the way back and the other view", () => {
    const sides = help({ with: "answer", sides: true });
    assert.equal(textOf(button(sides, 'data-type="back"')), "Back to my code");
    assert.equal(
      textOf(button(sides, 'data-type="sides"')),
      "Show in one view",
    );
    assert.match(sides, /on the left\.[^]*on the right\./);
    // It takes over from the button that opened it.
    assert.doesNotMatch(sides, /data-type="answer"/);
    const one = help({ with: "answer", sides: false });
    assert.equal(textOf(button(one, 'data-type="sides"')), "Show side by side");
    assert.match(one, /Red lines are[^]*Green lines are/);
    assert.match(help(), /data-type="answer"/);
    assert.doesNotMatch(help(), /data-type="(back|sides)"/);
  });

  it("nothing above the tabs changes; the tab with the way back is marked", () => {
    const top = (compare?: LabModel["compare"]) => {
      const out = html({ compare, help: ready });
      return out.slice(0, out.indexOf('class="tabs"'));
    };
    for (const what of ["answer", "try"] as const)
      assert.equal(top({ with: what, sides: true }), top());
    const marked = (what: "answer" | "try") =>
      /data-tab="(\w+)"[^>]*class="marked"/.exec(
        html({ compare: { with: what, sides: true }, help: ready }),
      )?.[1];
    assert.equal(marked("answer"), "help");
    assert.equal(marked("try"), "tries");
    assert.doesNotMatch(html(), /class="marked"/);
  });

  it("an old try left open by a reload still has a way back", () => {
    const out = pane(html({ compare: { with: "try", sides: true } }), "tries");
    assert.match(out, /data-type="back"/);
  });
});

describe("lab html: Try it without a web server", () => {
  const tried = (over: Partial<NonNullable<LabModel["request"]>>) =>
    pane(html({ request: { ...idleRequest, ...over } }), "server");
  const call = { kind: "call", example: "f(1)" } as const;

  it("a function's request has the two kinds and the address, and a body only when the lab sends one", () => {
    const lab = {
      kind: "request",
      fn: "f",
      key: "path",
      method: "GET",
      path: "/",
      body: false,
    } as const;
    const out = tried({ lab, path: "/health" });
    assert.match(out, /Address<input[^>]*id="path" value="\/health"/);
    assert.match(out, /data-method="POST"/);
    assert.doesNotMatch(out, /id="body"|Stop server/);
    assert.match(tried({ lab: { ...lab, body: true } }), /id="body"/);
    assert.equal(textOf(button(out, 'id="send"')), "Send");
  });

  it("code to run is a box with the example, a command is one line", () => {
    const out = tried({ lab: call, text: 'f("<b>")' });
    assert.match(
      out,
      /<textarea[^>]*id="code"[^>]*>f\(&quot;&lt;b&gt;&quot;\)<\/textarea>/,
    );
    assert.equal(textOf(button(out, 'id="send"')), "Try it");
    assert.match(
      tried({
        lab: { kind: "program", example: "" },
        text: 'node index.js "a"',
      }),
      /<input[^>]*id="code" value="node index\.js &quot;a&quot;"/,
    );
    const settings = /Settings go in front/;
    assert.match(
      tried({ lab: { kind: "program", example: "PORT=4000 node index.js" } }),
      settings,
    );
    assert.doesNotMatch(
      tried({ lab: { kind: "program", example: "node index.js" } }),
      settings,
    );
    assert.match(
      button(tried({ lab: call, busy: true }), 'id="send"'),
      /disabled[^]*Running…/,
    );
  });

  it("shows what came back: the status by name, the value, what was printed, or the mistake", () => {
    const good = tried({
      lab: call,
      result: {
        ok: true,
        words: "Your code returned",
        status: 404,
        value: '"<x>"',
        printed: "hi",
      },
    });
    assert.match(good, /<h3>Your code returned<\/h3>/);
    assert.match(good, /<b class="now">404 Not Found<\/b>/);
    assert.match(good, /id="reply">[^]*&lt;x&gt;/);
    assert.match(good, /hi/);
    const bad = tried({
      lab: call,
      result: {
        ok: false,
        words: "Your code stopped with an error",
        value: "x",
      },
    });
    assert.match(bad, /<svg[^]*Your code stopped with an error/);
    assert.match(bad, /data-reply="Your code stopped with an error"/);
  });
});

describe("lab html: Try it with a web server", () => {
  const server = (
    over: Partial<NonNullable<LabModel["request"]>> = {},
  ): string =>
    pane(
      html({
        kind: "node",
        request: { ...idleRequest, ...over },
      }),
      "server",
    );

  it("has the two kinds of request, the address, what to send, and Send that needs no running server", () => {
    const out = server({ method: "POST", path: '/a"b', body: "<x>" });
    assert.match(
      button(out, 'data-method="GET"'),
      /aria-pressed="false"><b>GET<\/b><small>Ask for something</,
    );
    assert.match(
      button(out, 'data-method="POST"'),
      /aria-pressed="true"><b>POST<\/b><small>Send something</,
    );
    assert.match(
      out,
      /Address on your server<input[^>]*id="path" value="\/a&quot;b"/,
    );
    assert.match(
      out,
      /<label class="f">What to send with it<textarea[^>]*id="body"[^>]*>&lt;x&gt;<\/textarea>/,
    );
    const send = button(out, 'id="send"');
    assert.equal(textOf(send), "Send");
    assert.doesNotMatch(send, /disabled|data-type/);
    assert.match(server(), /<label class="f" hidden>What to send/);
    assert.doesNotMatch(out, /Stop server|Start/);
  });

  it('while it runs offers "Stop server"; while it waits Send does nothing', () => {
    assert.equal(
      textOf(button(server({ running: true }), 'data-type="serverStop"')),
      "Stop server",
    );
    assert.match(
      button(server({ busy: true }), 'id="send"'),
      /disabled[^]*Waiting for your server…/,
    );
  });

  it("shows the reply under its status, as text, cut", () => {
    const out = server({ reply: ["200 OK · 3 ms", "<h1>hi</h1>"] });
    assert.match(out, /Your server replied<\/h3>/);
    assert.match(out, /<b class="pass">200 OK<\/b><span>3 ms<\/span>/);
    assert.match(
      out,
      /<div class="out" id="reply"><div class="ln">&lt;h1&gt;hi&lt;\/h1&gt;<\/div><\/div>/,
    );
    assert.match(
      server({ reply: ["404 Not Found · 1 ms", "x"] }),
      /<b class="now">404 Not Found</,
    );
    assert.doesNotMatch(out, /·/);
    assert.match(
      server({ reply: ["204 No Content · 1 ms", ""] }),
      />\(an empty reply\)</,
    );
    assert.match(
      server({ reply: ["200 OK · 1 ms", "y".repeat(5000)] }),
      /Showing the first 2000 characters\./,
    );
  });

  it("shows today's notes and refusals", () => {
    const out = server({
      reply: ["No reply within 5 seconds."],
      note: "Your server must listen on process.env.PORT",
    });
    assert.match(out, /<span>No reply within 5 seconds\.<\/span>/);
    assert.match(out, /Your server must listen on process\.env\.PORT/);
    assert.doesNotMatch(out, /server replied|id="reply"/);
  });

  it("a server that stopped shows what it said, as text", () => {
    const out = server({
      reply: ["Your server stopped.", "ReferenceError: <x> is not defined"],
    });
    assert.match(
      out,
      /Your server stopped\.<\/span><\/div><div class="out" id="reply">ReferenceError: &lt;x&gt; is/,
    );
  });
});

describe("lab html: odd text stays text", () => {
  it("a long or odd check message is escaped and cut", () => {
    const r = report(0, 1);
    delete r.results[0]!.expected;
    r.results[0]!.message = `<script>alert(1)</script>\n${"y".repeat(4000)}`;
    const out = html({ state: run(r) });
    assert.doesNotMatch(out, /<script>alert/);
    assert.match(out, /&lt;script&gt;alert\(1\)/);
    assert.ok(!out.includes("y".repeat(2000)));
  });

  it("check names, the title and the answer's reason", () => {
    const out = html({
      title: 'Say "hi" <now>',
      checks: ["<b>Adds 10</b>"],
      help: {
        hints: [],
        answer: { state: "locked", reason: "<script>x</script>" },
      },
    });
    assert.match(out, /<h1 title="Say &quot;hi&quot; &lt;now&gt;">/);
    assert.match(out, /&lt;b&gt;Adds 10&lt;\/b&gt;/);
    assert.match(out, /&lt;script&gt;x/);
    assert.doesNotMatch(out, /<b>Adds|<script>x/);
  });

  it("after a reload every unfinished status is said, signed out too", () => {
    for (const [status, words] of [
      ["waiting", /It is sent to .+ when you are back online\./],
      ["checking", /is checking/],
      ["not-checked", /could not check this try/],
      ["different", /got a different result/],
    ] as const)
      assert.match(low(html({ attempts: [attempt(status, 2, 2)] })), words);
    assert.match(
      low(
        html({
          attempts: [attempt("not-checked", 2, 2)],
          signedOut: true,
          displayName: "VeoLMS",
        }),
      ),
      /Sign in to VeoLMS to have this checked there\./,
    );
  });
});

describe("lab html: a try in the list", () => {
  const row = (status: AttemptStatus) => ({
    ...attempt(status, 5, 8),
    n: 3,
    at: "2026-12-17T10:00:00.000Z",
  });
  const now = Date.parse("2026-12-17T10:04:00.000Z");

  it("says how far its check got", () => {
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
      assert.equal(word(row(status)), said);
    assert.equal(
      word({
        ...row("confirmed"),
        server: { ...server(2, 2)!, rerun: true },
      }),
      "4 min ago, confirmed",
    );
  });

  it("counts what the server counted once it has answered", () => {
    assert.equal(
      attemptItem(row("waiting"), now).label,
      "Try 3: 5 of 8 passed",
    );
    assert.equal(
      attemptItem({ ...row("confirmed"), server: server(2, 2) }, now).label,
      "Try 3: 2 of 2 passed",
    );
  });
});

describe("lab html: a hint's plain text", () => {
  it("loses the markdown symbols and keeps two lines", () => {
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

  it("code keeps every character", () => {
    assert.equal(
      plainTask(
        "Return `a * b` with **`sum_all(arr[0])`**, not MAX_SIZE or __dirname.\n```js\nif (a * b) {\n  _x(`hi`);\n}\n```\nSee [the _docs_](https://x.dev).",
        Infinity,
      ),
      "Return a * b with sum_all(arr[0]), not MAX_SIZE or __dirname.\nif (a * b) {\n  _x(`hi`);\n}\nSee the docs.",
    );
  });
});

describe("lab html: before the site has answered", () => {
  it("a local pass says so, with no pass, next lab or hint yet", () => {
    const out = html({
      state: passedRun("checking"),
      displayName: "ProCodrr",
      help: hints,
      next: { courseId: "c", lab: lab("a4") },
    });
    assert.match(
      out,
      /<h2 class="t">5 of 5 checks passed<\/h2><div class="checks two">.*?<\/div><p class="sec">Passed on your computer\. ProCodrr is checking it now\.<\/p>/,
    );
    assert.doesNotMatch(out, /Lab passed|data-type="continue"|>Hint</);
    assert.equal(textOf(button(out, 'data-type="run"')).includes("Run"), true);
    assert.equal(low(out).match(/class="sr">Passed: /g)?.length, 5);
  });

  it("a task whose checks are on the way, or could not come, says which", () => {
    assert.match(
      html({ task: "", noSuite: "loading" }),
      /data-pane="task"><div class="col task"><p>Loading the task…<\/p>/,
    );
    assert.match(
      html({ task: "", noSuite: "failed" }),
      /<p>Could not load the task\. Check your connection, then open the lab again\.<\/p>/,
    );
  });
});
