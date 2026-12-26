import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { CheckReport, CheckResult } from "@veolms/code-checker";

import type { Attempt, AttemptStatus } from "../attempts.ts";
import { emptyHtml, labHtml, type LabModel } from "../lab-html.ts";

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
  logo: "",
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
const hints = { hints: [{ n: 1, body: "Use +." }] };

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

  it("has a tab for Task, Help, My tries, and Try it for a Node lab only", () => {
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
      tabs(html({ kind: "node" })).at(-1),
      "server false Try it",
    );
  });

  it("one tip at most, above the task, with its close button", () => {
    assert.doesNotMatch(html(), /tipClose/);
    const out = html({ tip: { id: "run", text: "Press <Run>." } });
    assert.match(out, /Press &lt;Run&gt;\./);
    assert.match(
      button(out, 'data-type="tipClose"'),
      /aria-label="Close this tip"/,
    );
    assert.ok(out.indexOf("tipClose") < out.indexOf("Return the sum."));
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
    assert.match(out, /class="checks two"/);
    assert.match(low(html({ checks: ["One"] })), /1 check to pass/);
    assert.doesNotMatch(low(html({ checks: [] })), /to pass/);
  });

  it("while running says so, and Run waits", () => {
    const out = html({ state: { phase: "running", done: 2, total: 5 } });
    assert.match(out, /<h2 class="t">Checking your code…<\/h2>/);
    assert.match(button(out, 'data-type="run"'), /disabled/);
    assert.equal(out.match(/class="chk wait"/g)?.length, 5);
    assert.doesNotMatch(out, /data-type="output"/);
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
    assert.match(out, /data-type="output">See the output</);
  });

  it('after any run offers "See the output", not before', () => {
    for (const kind of ["function", "node"] as const) {
      assert.match(
        html({ kind, state: run() }),
        /data-type="output">See the output</,
      );
      assert.match(html({ kind, state: passedRun() }), /data-type="output"/);
      assert.doesNotMatch(html({ kind }), /data-type="output"/);
    }
  });
});

describe("lab html: failed", () => {
  it("shows the score, the parts, the first failing check open and the rest as rows", () => {
    const out = low(html({ state: run(), help: hints }));
    assert.match(out, /<h2 class="t">2 of 5 checks passed<\/h2>/);
    const bits = /<div class="bits" aria-hidden="true">(.*?)<\/div>/.exec(out)!;
    assert.equal(bits[1], '<i class="y"></i>'.repeat(2) + "<i></i>".repeat(3));
    const card = out.slice(
      out.indexOf('class="card"'),
      out.indexOf('class="checks"'),
    );
    assert.match(card, /Check 3/);
    assert.match(
      card,
      /We called<\/dt><dd><div class="out">add\(2, 1\)<\/div><\/dd><dt>Should return<\/dt><dd><div class="out want">3<\/div><\/dd><dt>You returned<\/dt><dd><div class="out got">0<\/div>/,
    );
    assert.doesNotMatch(card, /Expected 3/);
    assert.match(card, /data-type="jump" data-n="2"[^]*Show line 8</);
    assert.match(button(card, 'data-tab="help"'), /<span>Get a hint<\/span>/);
    // The other four are rows: the open one is not listed again.
    const rows = out.slice(out.indexOf('class="checks"'));
    assert.deepEqual(
      [...rows.matchAll(/<\/span>(Check \d)</g)].map((m) => m[1]),
      ["Check 1", "Check 2", "Check 4", "Check 5"],
    );
    assert.match(rows, /<span class="sr">Passed: <\/span>Check 1/);
    assert.match(rows, /<span class="sr">Failed: <\/span>Check 4/);
    assert.doesNotMatch(out, /Lab passed/);
  });

  it("another failing row opens to its own three values and its own line", () => {
    const out = low(html({ state: run() }));
    const row = out.slice(out.indexOf('data-open="3"'));
    assert.match(row, /^data-open="3" aria-expanded="false">/);
    const inside = row.slice(
      row.indexOf('<div class="more" hidden>'),
      row.indexOf('data-open="4"'),
    );
    assert.match(inside, /add\(3, 1\)/);
    assert.match(inside, />4<\/div>/);
    assert.match(inside, />0<\/div>/);
    assert.match(inside, /data-type="jump" data-n="3"/);
    assert.doesNotMatch(out, /Get a hint/);
  });

  it("names the other file a line is in", () => {
    const r = report(2, 3);
    r.results[2] = { ...r.results[2]!, file: "helper.js", line: 7 };
    assert.match(html({ state: run(r) }), /Show line 7 of helper\.js</);
  });

  it("a Node lab's words are sent and replied", () => {
    const out = html({ kind: "node", state: run() });
    assert.match(out, /We sent<\/dt>[^]*Should reply<\/dt>[^]*You replied</);
    assert.doesNotMatch(out, /We called|You returned/);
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
    assert.match(html({ state: run(r) }), /class="out got">nothing</);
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
    assert.match(out, /class="out want">&lt;script&gt;alert\(1\)/);
    assert.match(out, /x \(cut\)<\/div>/);
    assert.ok(!out.includes("x".repeat(2000)));
  });

  it("says plainly how far the server's check got", () => {
    const said = (status: AttemptStatus, over: Partial<LabModel> = {}) =>
      low(html({ state: run(report(2, 5), { status }), ...over }));
    assert.match(said("waiting"), /Waiting to send\./);
    assert.match(said("checking"), /ProCodrr is checking…|is checking…/);
    assert.match(said("not-checked"), /could not check this attempt/);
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
      /<h2 class="t">Lab passed<\/h2><p class="sec">([^<]*)<\/p>/.exec(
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
      line("checking"),
      "Passed on your computer. ProCodrr is checking it now.",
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
      /5 of 5 checks passed[^]*could not check this attempt/,
    );
    assert.equal(
      /<p class="sec">([^<]*)<\/p>/.exec(
        html({ state: passedRun("confirmed", 1) }),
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
  it("shows the newest try's count and status, not the checks to pass", () => {
    const out = low(html({ attempts: [attempt("waiting")] }));
    assert.match(out, /2 of 5 checks passed/);
    assert.match(out, /Waiting to send\./);
    assert.doesNotMatch(
      out,
      /to pass|class="chk|Lab passed|data-type="output"/,
    );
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
