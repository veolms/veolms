import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { CheckReport } from "@veolms/code-checker";

import type { Attempt } from "../attempts.ts";
import {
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
  kind: "Node.js",
  title: "Answer /health with JSON",
  task: "Reply to GET /health.",
  state: finished(),
  attempts: [row(7, "confirmed"), row(6, "waiting")],
  now: Date.parse("2026-12-17T10:00:30.000Z"),
  ...over,
});
const html = (m: StripModel) => stripHtml(m, "N0NCE", "vscode-resource:");

describe("strip html", () => {
  it('the strip shows "Run & check", "6 of 8 checks passed" and one bar segment per check', () => {
    const out = html(model());
    assert.match(out, /Run &amp; check/);
    assert.match(out, /Ctrl Enter/);
    assert.match(out, /<b>6 of 8<\/b><span>checks passed<\/span>/);
    assert.equal(out.match(/<i class="seg /g)?.length, 8);
    assert.equal(out.match(/class="seg x"/g)?.length, 2);
  });

  it('while running the button reads "Checking… 3 of 8" and is disabled', () => {
    const out = html(model({ state: { phase: "running", done: 3, total: 8 } }));
    assert.match(out, /<button[^>]*id="run"[^>]*disabled/);
    assert.match(out, /Checking… 3 of 8/);
    assert.equal(out.match(/<i class="seg /g)?.length, 8);
  });

  it("a stopped run says why, with the link as text, and offers Run & check", () => {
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
    assert.match(out, /Download Node\.js: https:\/\/nodejs\.org/);
    assert.match(out, /Run &amp; check/);
    assert.doesNotMatch(out, /checks passed/);
  });

  it('viewing an attempt shows "Restore attempt 5" and "Back to my code"', () => {
    const out = html(model({ viewing: 5 }));
    assert.match(out, /Restore attempt 5/);
    assert.match(out, /Back to my code/);
    assert.match(out, /Looking at attempt 5/);
    assert.doesNotMatch(out, /Run &amp; check/);
  });

  it("says plainly how far ProCodrr's check got", () => {
    const server = {
      passed: 8,
      total: 8,
      nodeVersion: null,
      rerun: true,
      results: report(8, 8).results,
    };
    assert.match(
      html(model({ state: finished("confirmed", { server }) })),
      /Confirmed by ProCodrr/,
    );
    // A pass the server only took on trust is saved, not confirmed.
    const saved = html(
      model({
        state: finished("confirmed", { server: { ...server, rerun: false } }),
      }),
    );
    assert.match(saved, /Saved on ProCodrr/);
    assert.doesNotMatch(saved, /Confirmed by/);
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
      html(model({ state: finished("different") })),
      /ProCodrr got a different result/,
    );
  });

  it("a local pass shows passed on your computer and checking, not a green mark", () => {
    const pass = finished("checking", { report: report(8, 8) });
    const out = html(model({ state: pass }));
    assert.match(out, /Passed on your computer\. ProCodrr is checking…/);
    assert.doesNotMatch(out, /sent good/);
    assert.match(
      html(model({ state: finished("checking") })),
      /ProCodrr is checking…/,
    );
  });

  it("only a confirmed pass gets the green line", () => {
    const pass = {
      passed: 8,
      total: 8,
      nodeVersion: null,
      results: report(8, 8).results,
    };
    const green = html(
      model({
        state: finished("confirmed", { report: report(8, 8), server: pass }),
      }),
    );
    assert.match(green, /sent good/);
    // The tick follows the server's verdict, not the learner's own run.
    const noServer = html(
      model({ state: finished("confirmed", { report: report(8, 8) }) }),
    );
    assert.doesNotMatch(noServer, /sent good/);
    // An agreed fail is a fail: no confirmed line at all.
    const fail = {
      passed: 6,
      total: 8,
      nodeVersion: null,
      results: report(6, 8).results,
    };
    const failed = html(
      model({ state: finished("confirmed", { server: fail }) }),
    );
    assert.doesNotMatch(failed, /Confirmed by/);
    assert.doesNotMatch(failed, /sent good/);
  });

  it("after a disagreement the bar shows the server's checks", () => {
    const server = {
      passed: 3,
      total: 4,
      nodeVersion: null,
      results: report(3, 4).results,
    };
    const out = html(
      model({
        state: finished("different", { report: report(4, 4), server }),
      }),
    );
    assert.match(out, /<b>3 of 4<\/b>/);
    assert.equal(out.match(/class="seg x"/g)?.length, 1);
  });

  it("whenever the server has a result, the bar, the score and the attempt's line use its counts", () => {
    // Both failed, so the server "agreed", yet it counted differently from the laptop.
    const server = {
      passed: 4,
      total: 5,
      nodeVersion: null,
      results: report(4, 5).results,
      rerun: true,
    };
    const out = html(
      model({
        state: finished("confirmed", { report: report(6, 8), server }),
        attempts: [{ ...row(7, "confirmed"), server }],
      }),
    );
    assert.match(out, /<b>4 of 5<\/b>/);
    assert.equal(out.match(/class="seg ok"/g)?.length, 4);
    assert.match(out, /Attempt 7 · 4\/5 · just now · confirmed</);
    // No server result yet: the local count stays.
    const local = html(
      model({
        state: finished("checking", { report: report(6, 8) }),
        attempts: [row(7, "checking")],
      }),
    );
    assert.match(local, /<b>6 of 8<\/b>/);
    assert.match(local, /Attempt 7 · 5\/8 /);
  });

  it("a server result with its check details pruned still shows its score, not 0 of 0", () => {
    const server = { passed: 3, total: 5, nodeVersion: null, results: [] };
    const out = html(
      model({ state: finished("different", { report: report(6, 8), server }) }),
    );
    assert.match(out, /<b>3 of 5<\/b>/);
    assert.match(out, /aria-label="3 of 5 checks passed"/);
    assert.equal(out.match(/<i class="seg /g)?.length ?? 0, 0);
  });

  it("the attempts list shows waiting, checking, confirmed, different, not checked", () => {
    const out = html(
      model({
        attempts: [
          row(5, "waiting"),
          row(4, "checking"),
          {
            ...row(3, "confirmed"),
            server: {
              passed: 5,
              total: 8,
              nodeVersion: null,
              results: report(5, 8).results,
              rerun: true,
            },
          },
          row(2, "different"),
          row(1, "not-checked"),
        ],
      }),
    );
    for (const [n, suffix] of [
      [5, "waiting"],
      [4, "checking"],
      [3, "confirmed"],
      [2, "different"],
      [1, "not checked"],
    ] as const)
      assert.match(
        out,
        new RegExp(`Attempt ${n} · 5/8 · just now · ${suffix}<`),
      );
    assert.ok(out.indexOf("Attempt 5 ·") < out.indexOf("Attempt 1 ·"));
    // A result the server took on trust without running it is "saved", not "confirmed".
    const trusted = html(model({ attempts: [row(3, "confirmed")] }));
    assert.match(trusted, /Attempt 3 · 5\/8 · just now · saved</);
  });

  it("after a window reload the score is the server's when it has answered, else the local one", () => {
    const server = { passed: 2, total: 8, results: [], nodeVersion: null };
    const idle = { phase: "idle" } as const;
    const out = html(
      model({
        state: idle,
        attempts: [{ ...row(3, "different"), server }, row(2, "confirmed")],
      }),
    );
    assert.match(out, /<b>2 of 8<\/b>/);
    assert.match(
      html(model({ state: idle, attempts: [row(3, "waiting")] })),
      /<b>5 of 8<\/b>/,
    );
  });

  it("a restored copy has no status suffix", () => {
    assert.match(
      html(model({ attempts: [row(2, "local")] })),
      /Attempt 2 · 5\/8 · just now<\/option>/,
    );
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

  it("an unknown or malformed attempt number from the strip is ignored", () => {
    const known = [1, 2];
    assert.deepEqual(parseStripMessage({ type: "view", n: 2 }, known), {
      type: "view",
      n: 2,
    });
    assert.deepEqual(parseStripMessage({ type: "run" }, known), {
      type: "run",
    });
    for (const bad of [
      null,
      "x",
      5,
      {},
      { type: "boom" },
      { type: "view" },
      { type: "view", n: 9 },
      { type: "restore", n: 1.5 },
      { type: "restore", n: "1" },
      { type: "view", n: NaN },
    ])
      assert.equal(parseStripMessage(bad, known), undefined);
  });

  describe("help: hints and the answer", () => {
    const helped = (help: StripModel["help"]) => html(model({ help }));

    it("shows an open hint as plain text and a locked one by its count only", () => {
      const out = helped({
        hints: [
          { n: 1, body: "Use <b>+</b> not -" },
          { n: 2, left: 1 },
          { n: 3, left: 3 },
        ],
      });
      assert.doesNotMatch(out, /<details/);
      assert.match(out, /<small>Hint 1 of 3<\/small>/);
      assert.match(out, /Use &lt;b&gt;\+&lt;\/b&gt; not -/);
      assert.doesNotMatch(out, /<b>\+<\/b>/);
      assert.match(out, /Hint 2 opens after 1 more try\./);
      assert.match(out, /Hint 3 opens after 3 more tries\./);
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
        /data-type="answer"[^>]*>See the answer beside your code<span class="arrow">›<\/span>/,
      );
      const off = helped({ hints: [], answer: { state: "offline" } });
      assert.match(off, /disabled[^>]*>See the answer \(needs the internet\)</);
      assert.doesNotMatch(off, /data-type="answer"/);
      const locked = helped({
        hints: [],
        answer: { state: "locked", reason: "The answer opens when you pass." },
      });
      assert.doesNotMatch(locked, /See the answer/);
      assert.match(locked, /The answer opens when you pass\./);
    });

    it("draws no help column without help", () => {
      assert.doesNotMatch(html(model()), /HELP|class="side"/);
      assert.doesNotMatch(
        helped({ hints: [], answer: { state: "none" } }),
        /class="side"/,
      );
    });

    it("keeps the nonce policy, and moves the side under the main column when narrow", () => {
      const out = helped({ hints: [{ n: 1, body: "x" }] });
      assert.match(out, /default-src 'none'/);
      assert.match(out, /@media\(max-width:/);
    });

    it("an answer message is accepted with no extra fields", () => {
      assert.deepEqual(parseStripMessage({ type: "answer" }, []), {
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

  it("turns the bar green and makes the big button the next lab", () => {
    const out = win({ next: { title: "Sum an array" } });
    assert.match(
      out,
      /<button class="big green" data-type="next">[^]*Next lab: Sum an array/,
    );
    assert.match(out, /class="bar win"/);
    // As the approved picture: no Run & check button in the win state.
    assert.doesNotMatch(out, /data-type="run"|id="run"/);
    assert.match(
      out,
      /Nice work\. Run &amp; check again any time with Ctrl Enter\./,
    );
    assert.match(out, /class="strip two"/);
  });

  it("says it is confirming while the server checks, then shows the task again", () => {
    const out = win({ task: "Add two numbers." });
    assert.match(
      out,
      /<div class="task">Passed on your computer\. ProCodrr is confirming…<\/div>/,
    );
    assert.doesNotMatch(out, /Add two numbers/);
    assert.doesNotMatch(out, /is checking…/);
    const done = html(
      model({
        task: "Add two numbers.",
        win: true,
        displayName: "VeoLMS",
        state: finished("confirmed", {
          report: report(2, 2),
          server: {
            passed: 2,
            total: 2,
            nodeVersion: null,
            rerun: true,
            results: report(2, 2).results,
          } as never,
        }),
      }),
    );
    assert.match(done, /Add two numbers/);
    assert.doesNotMatch(done, /confirming/);
    assert.match(
      html(
        model({
          win: true,
          displayName: "VeoLMS",
          state: finished("checking", { report: report(2, 2) }),
        }),
      ),
      /VeoLMS is confirming…/,
    );
  });

  it("keeps Run & check as the big button when there is no next lab", () => {
    const out = win();
    assert.match(out, /<button class="big" id="run" data-type="run">/);
    assert.doesNotMatch(out, /data-type="next"/);
    assert.match(out, /class="bar win"/);
  });

  it("shows no Next and no green bar when it is not a win", () => {
    const out = html(model({ win: false }));
    assert.doesNotMatch(out, /data-type="next"|bar win|Nice work/);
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
    assert.deepEqual(parseStripMessage({ type: "next" }, []), {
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
    assert.ok(out.length < 20_000);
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
      parseStripMessage({ type: "send", input: { method: "PUT" } }, []),
      { type: "refused" },
    );
    assert.deepEqual(parseStripMessage({ type: "send" }, []), {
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
      ),
      { type: "send", input: { method: "POST", path: "/a", body: "b" } },
    );
    assert.deepEqual(parseStripMessage({ type: "serverStart" }, []), {
      type: "serverStart",
    });
    assert.deepEqual(parseStripMessage({ type: "serverStop" }, []), {
      type: "serverStop",
    });
    for (const input of [
      { method: "PUT", path: "/", body: "" },
      { method: "GET", path: "http://evil.example/", body: "" },
      { method: "GET", path: "evil", body: "" },
      null,
      "x",
    ])
      assert.deepEqual(parseStripMessage({ type: "send", input }, []), {
        type: "refused",
      });
    assert.deepEqual(parseStripMessage({ type: "send" }, []), {
      type: "refused",
    });
    assert.equal(parseStripMessage({ type: "draft", input: 1 }, []), undefined);
  });
});

describe("Ask about this check", () => {
  const withAsk = (ask: StripModel["ask"], over: Partial<StripModel> = {}) =>
    html(model({ ask, ...over }));
  const folded = { canAsk: true, open: false, text: "" };
  it("is a folded row under Help only when the model can ask", () => {
    const out = withAsk(folded);
    assert.match(
      out,
      /<button class="ghost" data-type="ask">Ask about this check<span class="arrow">›<\/span><\/button>/,
    );
    assert.doesNotMatch(out, /<textarea[^>]*id="askText"/);
    assert.doesNotMatch(html(model()), /Ask about this check/);
    assert.doesNotMatch(
      withAsk({ ...folded, canAsk: false }),
      /Ask about this check/,
    );
  });
  it("open shows the post to edit, Post, Cancel and who sees it", () => {
    const out = withAsk({ canAsk: true, open: true, text: "# T\n\nbody" });
    assert.match(out, /Ask the lesson discussion/);
    assert.match(out, /Your post \(you can edit it\)/);
    assert.match(out, /<textarea[^>]*id="askText"[^>]*>[^<]*# T/);
    assert.match(out, /data-type="askSend"[^>]*>Post to the discussion/);
    assert.match(out, /data-type="askDiscard"[^>]*>Cancel/);
    assert.match(out, /WHO SEES IT/);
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
      assert.deepEqual(parseStripMessage({ type }, []), { type });
    assert.deepEqual(parseStripMessage({ type: "askText", text: "hi" }, []), {
      type: "askText",
      text: "hi",
    });
    assert.equal(
      parseStripMessage({ type: "askText", text: 5 }, []),
      undefined,
    );
    assert.equal(
      parseStripMessage({ type: "askText", text: "x".repeat(30_001) }, []),
      undefined,
    );
  });
});
