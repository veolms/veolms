import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { runInNewContext } from "node:vm";

import type { CheckReport } from "@veolms/code-checker";

import type { Attempt } from "../attempts.ts";
import { emptyHtml, labHtml, type LabModel } from "../lab-html.ts";
import { labShell, parseLabMessage } from "../lab-page.ts";

/* ---------- a page: only what the script uses, over the real markup ---------- */

type Handler = (e: Record<string, unknown>) => void;
const VOID = new Set(["input", "br", "hr", "img", "meta"]);
const unescape = (s: string) =>
  s.replace(
    /&(amp|lt|gt|quot|#39);/g,
    (_, e) =>
      ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" })[e as "amp"],
  );

class Doc {
  body: El = new El(this, "body");
  activeElement: El = this.body;
  focused = true;
  listeners: Record<string, Handler[]> = {};
  hasFocus = () => this.focused;
  addEventListener(name: string, fn: Handler) {
    (this.listeners[name] ??= []).push(fn);
  }
  getElementById = (id: string) => this.body.querySelector(`#${id}`);
  fire(name: string, e: Record<string, unknown>) {
    for (const l of this.listeners[name] ?? []) l(e);
  }
}

class El {
  children: El[] = [];
  parentElement: El | null = null;
  attrs = new Map<string, string>();
  style: Record<string, unknown> = {};
  text = "";
  value = "";
  scrollTop = 0;
  height = 0;
  selectionStart = 0;
  selectionEnd = 0;
  scrolledIntoView = 0;
  doc: Doc;
  tag: string;
  constructor(doc: Doc, tag: string) {
    this.doc = doc;
    this.tag = tag;
  }

  get tagName() {
    return this.tag.toUpperCase();
  }
  get id() {
    return this.attrs.get("id") ?? "";
  }
  get className() {
    return this.attrs.get("class") ?? "";
  }
  get dataset() {
    return Object.fromEntries(
      [...this.attrs]
        .filter(([k]) => k.startsWith("data-"))
        .map(([k, v]) => [k.slice(5), v]),
    ) as Record<string, string>;
  }
  get hidden() {
    return this.attrs.has("hidden");
  }
  set hidden(on: boolean) {
    if (on) this.attrs.set("hidden", "");
    else this.attrs.delete("hidden");
  }
  get disabled() {
    return this.attrs.has("disabled");
  }
  get readOnly() {
    return this.attrs.has("readonly");
  }
  get textContent(): string {
    return this.text + this.children.map((c) => c.textContent).join("");
  }
  set textContent(t: string) {
    this.text = t;
    this.children = [];
  }
  set innerHTML(html: string) {
    for (let a: El | null = this.doc.activeElement; a; a = a.parentElement)
      if (a.parentElement === this) this.doc.activeElement = this.doc.body;
    this.children = [];
    parse(this, html);
  }
  get nextElementSibling(): El | null {
    const all = this.parentElement!.children;
    return all[all.indexOf(this) + 1] ?? null;
  }
  getAttribute = (name: string) => this.attrs.get(name) ?? null;
  hasAttribute = (name: string) => this.attrs.has(name);
  setAttribute = (name: string, v: string) => void this.attrs.set(name, v);
  matches(selector: string): boolean {
    const parts = selector.match(
      /\[[\w-]+(?:="[^"]*")?\]|#[\w-]+|\.[\w-]+|^[a-z]+/g,
    )!;
    return parts.every((p) => {
      if (p[0] === "#") return this.id === p.slice(1);
      if (p[0] === ".") return this.className.split(" ").includes(p.slice(1));
      if (p[0] !== "[") return this.tag === p;
      const [, name, value] = /\[([\w-]+)(?:="([^"]*)")?\]/.exec(p)!;
      return value === undefined
        ? this.attrs.has(name!)
        : this.attrs.get(name!) === value;
    });
  }
  closest(selector: string): El | null {
    if (this.matches(selector)) return this;
    return this.parentElement?.closest(selector) ?? null;
  }
  querySelectorAll(selector: string): El[] {
    return this.children.flatMap((c) => [
      ...(c.matches(selector) ? [c] : []),
      ...c.querySelectorAll(selector),
    ]);
  }
  querySelector = (selector: string) =>
    this.querySelectorAll(selector)[0] ?? null;
  focus() {
    if (this.disabled || this.closest("[hidden]")) return;
    this.doc.activeElement = this;
    this.doc.focused = true;
    this.doc.fire("focusin", { target: this });
  }
  setSelectionRange(s: number, e: number) {
    this.selectionStart = s;
    this.selectionEnd = e;
  }
  scrollIntoView() {
    this.scrolledIntoView++;
  }
  getBoundingClientRect() {
    return { height: this.height };
  }
  setPointerCapture() {}
}

function parse(root: El, html: string) {
  let at = root;
  for (const [, close, tag, attrs, self, text] of html.matchAll(
    /<(\/?)([a-zA-Z][\w-]*)((?:\s+[\w:-]+(?:="[^"]*")?)*)\s*(\/?)>|([^<]+)/g,
  )) {
    // Text is kept on its parent, so sibling walks see elements only.
    if (text !== undefined) at.text += unescape(text);
    else if (close) at = at.parentElement!;
    else {
      const el = new El(root.doc, tag!);
      el.parentElement = at;
      at.children.push(el);
      for (const [, name, v] of attrs!.matchAll(/([\w:-]+)(?:="([^"]*)")?/g))
        el.attrs.set(name!, unescape(v ?? ""));
      if (!self && !VOID.has(tag!)) at = el;
    }
  }
  for (const el of root.querySelectorAll("input"))
    el.value = el.getAttribute("value") ?? "";
  for (const el of root.querySelectorAll("textarea")) el.value = el.textContent;
  for (const el of root.querySelectorAll("select")) {
    const options = el.querySelectorAll("option");
    el.value = (
      options.find((o) => o.hasAttribute("selected")) ?? options[0]!
    ).getAttribute("value")!;
  }
}

const shell = labShell({
  nonce: "N0NCE",
  csp: "vscode-resource:",
  font: "vscode-resource:/media/manrope-core.woff2",
});

/** Loads the shell and runs its script; `state` is what VS Code kept from the page before. */
function page(state?: Record<string, unknown>) {
  const doc = new Doc();
  parse(doc.body, /<body>([\s\S]*?)<script/.exec(shell)![1]!);
  const posted: { type: string }[] = [];
  let kept = state;
  const windowListeners: Record<string, Handler> = {};
  const globals: Record<string, unknown> = runInNewContext(
    /<script nonce="N0NCE">([\s\S]*)<\/script>/.exec(shell)![1]! + "\nthis",
    {
      document: doc,
      window: {
        innerWidth: 290,
        outerWidth: 1452,
        addEventListener: (name: string, fn: Handler) =>
          (windowListeners[name] = fn),
      },
      acquireVsCodeApi: () => ({
        postMessage: (m: unknown) => posted.push(JSON.parse(JSON.stringify(m))),
        getState: () => kept,
        setState: (s: Record<string, unknown>) =>
          (kept = JSON.parse(JSON.stringify(s))),
      }),
    },
  );
  const $ = (selector: string) => doc.body.querySelector(selector)!;
  const click = (selector: string | El) => {
    const el = typeof selector === "string" ? $(selector) : selector;
    // A pressed button takes the keyboard, as in the editor's page.
    el.focus();
    doc.fire("click", { target: el });
  };
  return {
    doc,
    $,
    all: (selector: string) => doc.body.querySelectorAll(selector),
    click,
    draw: (model: Partial<LabModel> = {}, lab = "A", tab?: string) =>
      windowListeners.message!({
        data: { type: "draw", lab, html: labHtml(base(model)), tab },
      }),
    drawHtml: (html: string, lab: string) =>
      windowListeners.message!({ data: { type: "draw", lab, html } }),
    key(target: El | null, init: Record<string, unknown>) {
      const stopped: string[] = [];
      doc.fire("keydown", {
        target: target ?? doc.body,
        preventDefault: () => stopped.push("preventDefault"),
        stopPropagation: () => stopped.push("stopPropagation"),
        ...init,
      });
      return stopped;
    },
    /** The learner types: the box's value changes and the page hears it. */
    type(selector: string, value: string, caret = value.length) {
      const el = $(selector);
      el.focus();
      el.value = value;
      el.setSelectionRange(caret, caret);
      doc.fire("input", { target: el });
    },
    scroll(selector: string, top: number) {
      const el = $(selector);
      el.scrollTop = top;
      doc.fire("scroll", { target: el });
    },
    said: () => $("#say").textContent,
    /** What the learner's presses sent: the two messages of loading are left out. */
    posted: () =>
      posted.filter((m) => m.type !== "size" && m.type !== "ready") as object[],
    loaded: () => posted,
    resize: () => windowListeners.resize!({}),
    /** VS Code hands the page the keyboard. */
    handed: () => (globals.focus as () => void)(),
    /** The panel gets the keyboard, or loses it. */
    keyboard: (on: boolean) => {
      doc.focused = on;
      windowListeners[on ? "focus" : "blur"]!({});
    },
    state: () => kept!,
  };
}

/* ---------- what is drawn ---------- */

const results = (passed: number, total: number) =>
  Array.from({ length: total }, (_, i) => ({
    id: `t${i}`,
    name: `Check ${i + 1}`,
    hidden: false,
    passed: i < passed,
    ms: 1,
    expected: `${i + 1}`,
    actual: i < passed ? `${i + 1}` : "0",
  }));
const report = (passed: number, total = 5): CheckReport => ({
  durationMs: 1,
  results: results(passed, total),
});
const finished = (
  n: number,
  passed = 2,
  status = "waiting",
): LabModel["state"] =>
  ({
    phase: "finished",
    attempt: { n } as Attempt,
    report: report(passed),
    status,
    ...(status === "confirmed" && {
      server: {
        passed,
        total: 5,
        nodeVersion: null,
        results: results(passed, 5),
      },
    }),
    folder: "/lab",
    entry: "index.js",
    files: ["index.js"],
    entryLine: 8,
    showHiddenInputs: false,
  }) as LabModel["state"];
const running = { phase: "running", done: 0, total: 5 } as const;
const request = {
  lab: { kind: "server" } as const,
  running: true,
  listening: true,
  port: 4000,
  method: "GET" as const,
  path: "/",
  body: "",
};
const asking = { canAsk: true, open: true, text: "My post", code: true };
const tries: LabModel["attempts"] = [
  {
    n: 1,
    at: "2026-01-01T00:00:00Z",
    passed: 2,
    total: 5,
    status: "waiting",
    results: results(2, 5),
  },
];
function base(over: Partial<LabModel> = {}): LabModel {
  return {
    title: "Add",
    task: "Return the sum.",
    kind: "node",
    state: { phase: "idle" },
    checks: ["One", "Two"],
    attempts: tries,
    mac: false,
    barShown: true,
    help: { hints: [{ n: 1, body: "Use +." }] },
    request,
    ...over,
  };
}

const tab = (p: ReturnType<typeof page>) =>
  p.all("[data-tab]").find((b) => b.getAttribute("aria-pressed") === "true")!
    .dataset.tab;
const shown = (p: ReturnType<typeof page>) =>
  p
    .all("[data-pane]")
    .filter((e) => !e.hidden)
    .map((e) => e.dataset.pane);

/* ---------- the shell ---------- */

describe("lab page: the shell", () => {
  it("allows nothing but its own nonce'd style and script and the editor's font", () => {
    assert.match(shell, /default-src 'none'; font-src vscode-resource:;/);
    assert.equal(shell.match(/<script/g)?.length, 1);
    assert.equal(shell.match(/<style/g)?.length, 1);
    assert.match(shell, /<style nonce="N0NCE">/);
    assert.match(
      shell,
      /url\("vscode-resource:\/media\/manrope-core\.woff2"\)/,
    );
    assert.doesNotMatch(shell, /https?:\/\/|style="|uppercase/);
    assert.match(shell, /@media\(max-width:/);
  });

  it("nothing is cut off in a small panel, and a long file name breaks", () => {
    assert.match(shell, /#stack\{[^}]*overflow:auto/);
    assert.match(
      shell,
      /@media\(max-width:419px\) and \(max-height:600px\)\{\.run>#run\.big\{flex-basis:0\}/,
    );
    assert.match(
      shell,
      /\.acts>\.btn span\{min-width:0;overflow-wrap:anywhere\}/,
    );
  });

  it("the line for screen readers is outside what a draw replaces", () => {
    assert.match(
      shell,
      /<div id="app"><\/div><p id="say" class="sr" aria-live="polite"><\/p>/,
    );
  });

  it("says once how wide the panel and the window are, then that it is ready", () => {
    assert.deepEqual(page().loaded(), [
      { type: "size", width: 290, windowWidth: 1452 },
      { type: "ready" },
    ]);
  });
});

describe("lab page: its size", () => {
  it("is said again when it changes: the first reading can be of a panel half laid out", () => {
    const p = page();
    p.resize();
    assert.equal(p.loaded().filter((m) => m.type === "size").length, 2);
  });

  it("VS Code hands the keyboard back to the box that had it, or to Run", () => {
    const p = page();
    p.draw({ request }, "A", "server");
    p.handed();
    assert.equal(p.doc.activeElement.id, "run");
    p.type("#path", "/he");
    p.doc.activeElement = p.doc.body;
    p.handed();
    assert.equal(p.doc.activeElement.id, "path");
  });

  it("handed the keyboard while Run is busy, the page keeps it and Run has it after", () => {
    const p = page();
    p.draw();
    p.$("#run").focus();
    p.doc.activeElement = p.doc.body;
    p.keyboard(false);
    p.$("#run").attrs.set("disabled", "");
    p.handed();
    assert.equal(p.doc.focused, true);
    p.draw();
    assert.equal(p.doc.activeElement.id, "run");
  });
});

/** The check marked in the list, and the one whose values are on screen. */
const picked = (p: ReturnType<typeof page>) => [
  p.$('[data-pick][aria-pressed="true"]').getAttribute("data-pick"),
  p
    .all("[data-look]")
    .filter((el) => !el.hidden)
    .map((el) => el.getAttribute("data-look"))
    .join(),
];

/* ---------- a draw keeps the learner's place ---------- */

describe("lab page: a draw keeps what the learner had", () => {
  it("the tab, the picked check, the open rows, the scroll and the focused button", () => {
    const p = page();
    const printed = { ...finished(1), printed: "hi" } as LabModel["state"];
    p.draw({ state: printed });
    assert.deepEqual(picked(p), ["2", "2"]);
    p.click('[data-pick="3"]');
    assert.deepEqual(picked(p), ["3", "3"]);
    p.click('[data-open="printed"]');
    p.click('[data-tab="tries"]');
    p.click('[data-open="try-1"]');
    p.scroll('[data-pane="tries"]', 70);
    p.scroll('[data-pane="results"]', 40);
    p.click('[data-type="compare"]');
    p.draw({ state: printed });
    assert.equal(tab(p), "tries");
    assert.deepEqual(picked(p), ["3", "3"]);
    assert.deepEqual(shown(p), ["tries", "results"]);
    for (const open of ["printed", "try-1"]) {
      const row = p.$(`[data-open="${open}"]`);
      assert.equal(row.getAttribute("aria-expanded"), "true");
      assert.equal(row.nextElementSibling!.hidden, false);
    }
    assert.equal(p.$('[data-pane="tries"]').scrollTop, 70);
    assert.equal(p.$('[data-pane="results"]').scrollTop, 40);
    assert.equal(p.doc.activeElement, p.$('[data-type="compare"]'));
  });

  it("a row the learner closed stays closed", () => {
    const p = page();
    p.draw({ state: finished(1) });
    p.draw();
    p.click('[data-open="try-1"]');
    p.click('[data-open="try-1"]');
    p.draw();
    assert.equal(
      p.$('[data-open="try-1"]').getAttribute("aria-expanded"),
      "false",
    );
  });

  it("a row drawn open (the try being compared) stays open", () => {
    const p = page();
    p.draw({ viewing: 1 });
    p.click('[data-tab="tries"]');
    p.click('[data-open="try-1"]');
    p.draw({ viewing: 1 });
    assert.equal(
      p.$('[data-open="try-1"]').getAttribute("aria-expanded"),
      "true",
    );
  });

  it("the text and the caret in the post box, the address and what to send", () => {
    for (const [selector, model] of [
      ["#path", {}],
      ["#body", { request: { ...request, method: "POST" as const } }],
    ] as const) {
      const p = page();
      p.draw(model);
      p.click('[data-tab="server"]');
      p.type(selector, "half typed", 4);
      // A result arrives, drawn from what the extension had a moment ago.
      p.draw({ ...model, state: finished(1, 2, "checking") });
      const box = p.$(selector);
      // The box being typed in is not taken away for it.
      assert.notEqual(tab(p), "task", selector);
      assert.equal(box.value, "half typed", selector);
      assert.equal(box.selectionStart, 4, selector);
      assert.equal(p.doc.activeElement, box, selector);
    }
  });

  it("the scroll inside a box; a reply that just arrived starts at its top", () => {
    const p = page();
    const model = (said: string) => ({
      request: {
        ...request,
        method: "POST" as const,
        reply: ["200 OK", said],
      },
    });
    const boxes = ["#stack", "#body", "#reply"];
    const tops = () => boxes.map((box) => p.$(box).scrollTop);
    p.draw(model("hi"));
    for (const box of boxes) p.$(box).scrollTop = 50;
    p.draw(model("hi"));
    assert.deepEqual(tops(), [50, 50, 50]);
    p.draw(model("bye"));
    assert.deepEqual(tops(), [50, 50, 0]);
    p.draw(model("bye"), "B");
    assert.deepEqual(tops(), [0, 0, 0]);
  });

  it("goes to the tab a draw asks for: a try picked from the title bar", () => {
    const p = page();
    p.draw();
    p.draw({ viewing: 1 }, "A", "tries");
    assert.equal(tab(p), "tries");
    assert.deepEqual(shown(p), ["tries", "results"]);
    p.draw({ viewing: 1 });
    assert.equal(tab(p), "tries");
  });

  it("a pane being read by keyboard keeps it, also from a box inside it", () => {
    for (const [selector, pane] of [
      ['[data-pane="task"]', "task"],
      [".two", "results"],
    ] as const) {
      const p = page();
      p.draw({ state: finished(1) });
      p.$(selector).focus();
      p.draw({ state: finished(1) });
      assert.ok(p.doc.activeElement === p.$(`[data-pane="${pane}"]`), selector);
    }
  });

  it("a box dragged taller stays so, and the panel stays scrolled", () => {
    const p = page();
    const model = {
      request: { ...request, method: "POST" as const },
    };
    p.draw(model);
    p.$("#body").style.height = "300px";
    p.$("#stack").scrollTop = 30;
    p.draw(model);
    assert.equal(p.$("#body").style.height, "300px");
    assert.equal(p.$("#stack").scrollTop, 30);
    p.draw(model, "B");
    assert.equal(p.$("#body").style.height, undefined);
    assert.equal(p.$("#stack").scrollTop, 0);
  });

  it("takes nothing while the keyboard is in the editor", () => {
    const p = page();
    p.draw();
    p.click('[data-tab="help"]');
    p.doc.focused = false;
    p.draw();
    assert.equal(p.doc.activeElement, p.doc.body);
  });

  it("another lab starts on Task, with the first failing check, at the top, keeping only the divider", () => {
    const p = page();
    p.draw({ state: finished(1) });
    p.click('[data-pick="3"]');
    p.scroll('[data-pane="results"]', 40);
    p.$("#top").height = p.$("#low").height = 300;
    p.key(p.$("[data-sash]"), { key: "ArrowDown" });
    p.click('[data-tab="server"]');
    p.type("#path", "/mine");
    const share = p.state().share;
    assert.equal(share, 0.54);
    p.draw({ state: finished(1) }, "B");
    assert.equal(tab(p), "task");
    assert.deepEqual(picked(p), ["2", "2"]);
    assert.equal(p.$('[data-pane="results"]').scrollTop, 0);
    assert.equal(p.$("#path").value, "/");
    assert.equal(p.doc.activeElement, p.doc.body);
    assert.equal(p.state().share, share);
  });

  it("a tab this lab does not have falls back to Task", () => {
    const p = page();
    p.draw();
    p.click('[data-tab="server"]');
    p.draw({ kind: "function", request: undefined });
    assert.equal(tab(p), "task");
    assert.deepEqual(shown(p), ["task", "results"]);
  });

  it("a page VS Code made again keeps the tab, the picked check and the scroll, and takes no keyboard", () => {
    const first = page();
    first.draw({ state: finished(1) });
    first.click('[data-pick="3"]');
    first.click('[data-tab="help"]');
    first.scroll('[data-pane="help"]', 25);
    const again = page(first.state());
    again.draw({ state: finished(1) });
    assert.equal(tab(again), "help");
    assert.equal(again.$('[data-pane="help"]').scrollTop, 25);
    assert.deepEqual(picked(again), ["3", "3"]);
    assert.equal(again.doc.activeElement, again.doc.body);
    assert.equal(again.said(), "");
  });

  it("when the focused button is gone the keyboard goes to Run", () => {
    const p = page();
    p.draw({ tip: { id: "run", text: "Press Run." } });
    p.click('[data-type="tipClose"]');
    p.draw();
    assert.equal(p.doc.activeElement, p.$("#run"));
  });

  it("Run has the keyboard again once the check is over", () => {
    const p = page();
    p.draw();
    p.click("#run");
    p.draw({ state: running });
    assert.equal(p.doc.activeElement, p.doc.body);
    p.draw({ state: finished(2) });
    assert.equal(p.doc.activeElement, p.$("#run"));
  });

  it("the post box takes the keyboard when it opens, not on a draw after the learner left it", () => {
    const p = page();
    p.draw({ ask: { canAsk: true, open: false, text: "" } });
    p.click('[data-tab="help"]');
    p.click('[data-type="ask"]');
    p.draw({ ask: asking });
    assert.equal(p.doc.activeElement, p.$("#askText"));
    p.click('[data-type="askClose"]');
    p.draw({ ask: asking });
    assert.notEqual(p.doc.activeElement, p.$("#askText"));
  });

  it("the question keeps what is typed when it is drawn again, and the lab comes back where it was", () => {
    const p = page();
    const lab = {
      state: finished(1),
      ask: { canAsk: true, open: false, text: "" },
    };
    p.draw(lab);
    p.click('[data-tab="help"]');
    p.click('[data-type="ask"]');
    p.draw({ ...lab, ask: asking });
    p.type("#askText", "half typed", 4);
    p.draw({ ...lab, ask: { ...asking, text: "half" } });
    assert.equal(p.$("#askText").value, "half typed");
    assert.equal(p.$("#askText").selectionStart, 4);
    p.click('[data-type="askClose"]');
    p.draw(lab);
    assert.equal(tab(p), "help");
    assert.equal(p.doc.activeElement, p.$('[data-type="ask"]'));
    assert.equal(p.said(), ""); // the same result is not told twice
  });

  it("a run made while the question was open shows its results", () => {
    const p = page();
    p.draw({ state: finished(1) });
    p.click('[data-tab="help"]');
    p.draw({ state: finished(1), ask: asking });
    p.draw({ state: running });
    assert.equal(tab(p), "task");
    p.draw({ state: finished(2) });
    assert.equal(tab(p), "task");
    assert.notEqual(p.said(), "");
  });
});

/* ---------- presses ---------- */

describe("lab page: presses", () => {
  it("Run says Checking at once and is sent once until a draw", () => {
    const p = page();
    p.draw();
    p.click("#run");
    p.click("#run");
    p.key(null, { key: "Enter", ctrlKey: true });
    assert.deepEqual(p.posted(), [{ type: "run" }]);
    assert.match(p.$("#run").textContent, /Checking/);
    p.draw();
    assert.match(p.$("#run").textContent, /Run/);
    p.click("#run");
    assert.equal(p.posted().length, 2);
  });

  it("Next says Opening at once, is sent once, and is free again after a draw", () => {
    const p = page();
    const win = {
      state: finished(1, 5, "confirmed"),
      next: { lab: { title: "Echo" } } as LabModel["next"],
    };
    p.draw(win);
    p.click('[data-type="continue"]');
    p.click('[data-type="continue"]');
    assert.deepEqual(p.posted(), [{ type: "continue" }]);
    assert.match(p.$('[data-type="continue"]').textContent, /Opening/);
    p.draw(win);
    assert.match(p.$('[data-type="continue"]').textContent, /Next: Echo/);
    p.click('[data-type="continue"]');
    assert.equal(p.posted().length, 2);
  });

  it("a button with a name is posted, with its number; a disabled one is not", () => {
    const p = page();
    p.draw({
      state: finished(1),
      viewing: 1,
      compare: { with: "try", sides: true },
    });
    p.click('[data-type="jump"]');
    p.click('[data-type="restore"]');
    p.click('[data-type="back"]');
    p.click('[data-type="prev"]');
    assert.deepEqual(p.posted(), [
      { type: "jump", n: 2 },
      { type: "restore", n: 1 },
      { type: "back" },
    ]);
  });

  it("Send posts what is in the boxes; while one is on its way it posts nothing", () => {
    const p = page();
    p.draw();
    p.click("#send");
    p.draw({ request: { ...request, busy: true } });
    p.click("#send");
    p.key(p.$("#path"), { key: "Enter" });
    assert.deepEqual(p.posted(), [
      { type: "send", input: { method: "GET", path: "/", body: "" } },
    ]);
  });

  it('Send adds a missing "/" to the address and leaves the box alone', () => {
    const p = page();
    p.draw();
    p.type("#path", " users ");
    p.click("#send");
    assert.deepEqual(p.posted().at(-1), {
      type: "send",
      input: { method: "GET", path: "/users", body: "" },
    });
    assert.equal(p.$("#path").value, " users ");
  });

  it("Send leaves a pasted full address as it is, so it is refused", () => {
    const p = page();
    p.draw();
    for (const path of [
      "http://localhost:3000/users",
      "localhost:3000/users",
    ]) {
      p.draw();
      p.type("#path", path);
      p.click("#send");
      const sent = p.posted().at(-1);
      assert.deepEqual(sent, {
        type: "send",
        input: { method: "GET", path, body: "" },
      });
      assert.deepEqual(parseLabMessage(sent, [], 0), { type: "refused" });
    }
  });

  it("Try it posts the code, by its button or Ctrl+Enter; Enter is a new line", () => {
    const p = page();
    const call = {
      lab: { kind: "call", example: "f(1)" } as const,
      running: false,
      method: "GET" as const,
      path: "/",
      body: "",
      text: "f(1)",
    };
    const sent = (text: string) => ({
      type: "send",
      input: { method: "GET", path: "/", body: "", text },
    });
    p.draw({ request: call });
    p.click("#send");
    p.draw({ request: call });
    p.type("#code", "f(2)");
    p.key(p.$("#code"), { key: "Enter" });
    p.key(p.$("#code"), { key: "Enter", ctrlKey: true });
    assert.deepEqual(p.posted(), [
      sent("f(1)"),
      { ...sent("f(2)"), type: "draft" },
      sent("f(2)"),
    ]);
    // A command is one line: Enter runs it.
    const q = page();
    q.draw({
      request: {
        ...call,
        lab: { kind: "program", example: "node index.js" },
        text: "node index.js",
      },
    });
    q.key(q.$("#code"), { key: "Enter" });
    assert.deepEqual(q.posted(), [sent("node index.js")]);
  });

  it("changing the method shows or hides what to send, and is kept", () => {
    const p = page();
    p.draw();
    const label = () => p.$("#body").parentElement!;
    assert.equal(label().hidden, true);
    p.click('[data-method="POST"]');
    assert.equal(label().hidden, false);
    p.click('[data-method="GET"]');
    assert.equal(label().hidden, true);
    assert.deepEqual(p.posted()[0], {
      type: "draft",
      input: { method: "POST", path: "/", body: "" },
    });
  });

  it("what is typed is posted as it is typed", () => {
    const p = page();
    p.draw();
    p.type("#path", "/users");
    p.draw({
      ask: { ...asking, row: { name: "x", passed: false }, files: ["a"] },
    });
    p.type("#askText", "Why?");
    const box = p.$("#askCode") as unknown as { checked: boolean };
    box.checked = false;
    p.doc.fire("input", { target: box });
    assert.deepEqual(p.posted(), [
      { type: "draft", input: { method: "GET", path: "/users", body: "" } },
      { type: "askText", text: "Why?" },
      { type: "askCode", on: false },
    ]);
  });

  it("a reply that just arrived is brought into view, once", () => {
    const p = page();
    p.draw();
    p.click('[data-tab="server"]');
    const reply = { request: { ...request, reply: ["200 OK · 1 ms", "hi"] } };
    p.draw(reply);
    assert.equal(p.$("#result").scrolledIntoView, 1);
    p.draw(reply);
    assert.equal(p.$("#result").scrolledIntoView, 0);
  });

  it("the same answer to a second Send is brought into view and said again", () => {
    const p = page();
    p.draw();
    p.click('[data-tab="server"]');
    const refused = {
      request: { ...request, reply: ["Start the address with /"] },
    };
    for (let i = 0; i < 2; i++) {
      p.click("#send");
      p.draw(refused);
      assert.equal(p.$("#result").scrolledIntoView, 1);
    }
    p.draw(refused);
    assert.equal(p.$("#result").scrolledIntoView, 0);
  });

  it("a server on the wrong port is the result of Send, not a line below the view", () => {
    const p = page();
    p.draw();
    p.click('[data-tab="server"]');
    p.draw({
      request: { ...request, running: true, note: "Not on the port." },
    });
    assert.equal(p.$("#result").scrolledIntoView, 1);
    assert.match(p.said(), /Not on the port\./);
  });

  it("a long print keeps its place when the page is drawn again", () => {
    const p = page();
    const done = { state: { ...finished(1), printed: "many lines" } };
    p.draw(done as never);
    p.$(".printed").scrollTop = 500;
    p.draw({ ...done, busy: true } as never);
    assert.equal(p.$(".printed").scrollTop, 500);
  });

  it("a failure with nothing under its heading is brought into view too", () => {
    const p = page();
    p.draw();
    p.click('[data-tab="server"]');
    p.draw({ request: { ...request, reply: ["No reply within 5 seconds."] } });
    assert.equal(p.$("#result").scrolledIntoView, 1);
  });

  it("the open tab is brought into view on a narrow panel", () => {
    const p = page();
    p.draw();
    p.click('[data-tab="server"]');
    assert.ok(p.$('[data-tab="server"]').scrolledIntoView);
  });

  it("a tab press shows its pane and sends nothing", () => {
    const p = page();
    p.draw();
    p.click('[data-tab="help"]');
    assert.equal(tab(p), "help");
    assert.deepEqual(shown(p), ["help", "results"]);
    assert.deepEqual(p.posted(), []);
  });

  it("the Hint button beside Run opens Help at its top", () => {
    const p = page();
    p.draw({ state: finished(1) });
    p.click('[data-tab="help"][aria-pressed]');
    p.scroll('[data-pane="help"]', 90);
    p.click('[data-tab="task"]');
    const hint = p.all('[data-tab="help"]').at(-1)!;
    assert.match(hint.textContent, /hint/i);
    p.click(hint);
    assert.equal(tab(p), "help");
    // The keyboard goes to the Help tab, so the press is noticed.
    assert.ok(p.doc.activeElement === p.$('[data-tab="help"][aria-pressed]'));
    assert.equal(p.$('[data-pane="help"]').scrollTop, 0);
  });

  it("Run, or a new result, shows the Task tab with the results at their top", () => {
    const p = page();
    p.draw({ state: finished(1) });
    p.click('[data-tab="help"][aria-pressed]');
    p.scroll('[data-pane="results"]', 60);
    p.click("#run");
    assert.equal(tab(p), "task");
    assert.equal(p.$('[data-pane="results"]').scrollTop, 0);
    assert.deepEqual(p.posted(), [{ type: "run" }]);
    // Run from the editor: only the draws say so.
    for (const state of [
      running,
      finished(2),
      { phase: "stopped", message: "No." } as const,
    ]) {
      p.click('[data-tab="help"][aria-pressed]');
      p.scroll('[data-pane="results"]', 60);
      p.draw({ state });
      assert.equal(tab(p), "task", state.phase);
      assert.equal(p.$('[data-pane="results"]').scrollTop, 0, state.phase);
    }
  });

  it("the server's answer to a run on screen changes no tab", () => {
    const p = page();
    p.draw({ state: finished(1, 5, "checking") });
    p.click('[data-tab="help"][aria-pressed]');
    p.draw({ state: finished(1, 5, "confirmed") });
    assert.equal(tab(p), "help");
  });

  it("a new result shows its own first failing check; an open try stays open", () => {
    const p = page();
    p.draw({ state: finished(1) });
    p.click('[data-pick="3"]');
    p.click('[data-tab="tries"]');
    p.click('[data-open="try-1"]');
    p.draw({ state: finished(2) });
    assert.deepEqual(picked(p), ["2", "2"]);
    assert.equal(
      p.$('[data-open="try-1"]').getAttribute("aria-expanded"),
      "true",
    );
  });

  it("with no lab open, Continue is posted and Ctrl+Enter is left alone", () => {
    const p = page();
    p.drawHtml(emptyHtml({ title: "Sum" }, false), "");
    p.click('[data-type="continue"]');
    p.click('[data-type="labs"]');
    assert.deepEqual(p.key(null, { key: "Enter", ctrlKey: true }), []);
    assert.deepEqual(p.posted(), [{ type: "continue" }, { type: "labs" }]);
  });
});

/* ---------- keys ---------- */

describe("lab page: Ctrl+Enter", () => {
  for (const [name, init] of [
    ["Ctrl+Enter", { ctrlKey: true }],
    ["Cmd+Enter", { metaKey: true }],
  ] as const)
    it(`${name} runs the check from anywhere in the page, and does not reach VS Code`, () => {
      const p = page();
      p.draw();
      const stopped = p.key(null, { key: "Enter", ...init });
      assert.deepEqual(p.posted(), [{ type: "run" }]);
      assert.deepEqual(stopped, ["preventDefault", "stopPropagation"]);
    });

  it("plain Enter presses the button under the keyboard, as usual", () => {
    const p = page();
    p.draw();
    assert.deepEqual(p.key(null, { key: "Enter" }), []);
    assert.deepEqual(p.posted(), []);
  });

  it("while a check runs the key is left alone", () => {
    const p = page();
    p.draw({ state: running });
    assert.deepEqual(p.key(null, { key: "Enter", ctrlKey: true }), []);
    assert.deepEqual(p.posted(), []);
  });

  it("in the post box it posts, and never runs the check", () => {
    for (const init of [{ ctrlKey: true }, { metaKey: true }]) {
      const p = page();
      p.draw({ ask: asking });
      const stopped = p.key(p.$("#askText"), { key: "Enter", ...init });
      assert.deepEqual(p.posted(), [{ type: "askSend" }]);
      assert.deepEqual(stopped, ["preventDefault", "stopPropagation"]);
    }
  });

  it("while a post is going out it sends nothing, still stopped", () => {
    const p = page();
    p.draw({ ask: { ...asking, busy: true } });
    const stopped = p.key(p.$("#askText"), { key: "Enter", ctrlKey: true });
    assert.deepEqual(p.posted(), []);
    assert.deepEqual(stopped, ["preventDefault", "stopPropagation"]);
  });

  it("plain Enter in the post box is a new line", () => {
    const p = page();
    p.draw({ ask: asking });
    assert.deepEqual(p.key(p.$("#askText"), { key: "Enter" }), []);
    assert.deepEqual(p.posted(), []);
  });

  it("in the request boxes it sends, and does not reach VS Code", () => {
    for (const selector of ['[data-method="GET"]', "#path", "#body"]) {
      const p = page();
      p.draw();
      const stopped = p.key(p.$(selector), { key: "Enter", ctrlKey: true });
      assert.deepEqual(
        p.posted().map((m) => (m as { type: string }).type),
        ["send"],
        selector,
      );
      assert.deepEqual(stopped, ["preventDefault", "stopPropagation"]);
    }
  });

  it("plain Enter sends from the address only", () => {
    const p = page();
    p.draw();
    assert.deepEqual(p.key(p.$("#body"), { key: "Enter" }), []);
    assert.deepEqual(p.key(p.$('[data-method="GET"]'), { key: "Enter" }), []);
    assert.deepEqual(p.posted(), []);
    p.key(p.$("#path"), { key: "Enter" });
    assert.equal(p.posted().length, 1);
  });
});

/* ---------- the divider ---------- */

describe("lab page: the divider", () => {
  const sizes = (p: ReturnType<typeof page>) =>
    [p.$("#top").style.flexGrow, p.$("#low").style.flexGrow].map((v) =>
      v === undefined ? undefined : Math.round(Number(v) * 100) / 100,
    );
  const now = (p: ReturnType<typeof page>) =>
    p.$("[data-sash]").getAttribute("aria-valuenow");
  const laidOut = (p: ReturnType<typeof page>) => {
    p.$("#top").height = 300;
    p.$("#low").height = 300;
  };

  it("until it is moved both boxes are the same size, so Run stays where it is when pressed", () => {
    assert.match(shell, /#top,#low\{flex:\.5 1 0\}/);
    const p = page();
    for (const state of [{ phase: "idle" }, running, finished(1)] as const) {
      p.draw({ state });
      assert.deepEqual(sizes(p), [undefined, undefined]);
      assert.equal(p.$("#stack").className, "");
      assert.equal(now(p), "50");
    }
  });

  it("dragging sets the share, always between 0.2 and 0.8, and it stays", () => {
    const p = page();
    p.draw();
    laidOut(p);
    const sash = p.$("[data-sash]");
    const move = (name: string, clientY: number, buttons = 1) =>
      p.doc.fire(name, {
        target: sash,
        clientY,
        buttons,
        pointerId: 1,
        preventDefault() {},
      });
    move("pointerdown", 100);
    move("pointermove", 160);
    assert.deepEqual(sizes(p), [0.6, 0.4]);
    move("pointermove", 900);
    assert.deepEqual(sizes(p), [0.8, 0.2]);
    move("pointermove", -900);
    assert.deepEqual(sizes(p), [0.2, 0.8]);
    move("pointerup", -900, 0);
    move("pointermove", 100, 0);
    assert.deepEqual(sizes(p), [0.2, 0.8]);
    p.draw({ state: finished(1) });
    assert.deepEqual(sizes(p), [0.2, 0.8]);
    assert.equal(now(p), "20");
    const again = page(p.state());
    again.draw({}, "B");
    assert.deepEqual(sizes(again), [0.2, 0.8]);
  });

  it("the arrow keys move it 24px, within the same ends", () => {
    const p = page();
    p.draw();
    laidOut(p);
    assert.deepEqual(p.key(p.$("[data-sash]"), { key: "ArrowDown" }), [
      "preventDefault",
    ]);
    assert.deepEqual(sizes(p), [0.54, 0.46]);
    p.$("#top").height = 324;
    p.$("#low").height = 276;
    p.key(p.$("[data-sash]"), { key: "ArrowUp" });
    assert.deepEqual(sizes(p), [0.5, 0.5]);
    p.$("#top").height = 130;
    p.$("#low").height = 470;
    p.key(p.$("[data-sash]"), { key: "ArrowUp" });
    assert.deepEqual(sizes(p), [0.2, 0.8]);
  });
});

/* ---------- what is read out ---------- */

describe("lab page: read out to screen readers", () => {
  it("the check, its result, a pass and a stopped run, each once", () => {
    const p = page();
    p.draw();
    assert.equal(p.said(), "");
    p.draw({ state: running });
    assert.equal(p.said(), "Checking your code");
    p.draw({ state: finished(1) });
    assert.equal(p.said(), "2 of 5 checks passed. Fix this one: Check 3");
    p.$("#say").textContent = "-";
    p.draw({ state: finished(1) });
    p.draw({ state: finished(1), barShown: false });
    assert.equal(p.said(), "-");
    p.draw({ state: finished(2, 5, "confirmed") });
    assert.equal(p.said(), "Lab passed");
    p.draw({ state: { phase: "stopped", message: "Node.js is missing." } });
    assert.equal(p.said(), "Node.js is missing.");
  });

  it('a reply is "Your server replied 200 OK", again after the next Send', () => {
    const p = page();
    p.draw();
    const reply = { request: { ...request, reply: ["200 OK · 1 ms", "hi"] } };
    p.draw(reply);
    assert.equal(p.said(), "Your server replied 200 OK");
    p.$("#say").textContent = "-";
    p.draw(reply);
    assert.equal(p.said(), "-");
    p.draw({ request: { ...request, busy: true, reply: [] } });
    p.draw(reply);
    assert.equal(p.said(), "Your server replied 200 OK");
  });

  it("opening a lab that already has a result says nothing", () => {
    const p = page();
    p.draw();
    p.draw({ state: finished(1) }, "B");
    assert.equal(p.said(), "");
  });
});

/* ---------- messages the extension accepts ---------- */

describe("lab page: messages from the page", () => {
  const parsed = (m: unknown, known: number[] = [], rows = 0) =>
    parseLabMessage(m, known, rows);

  it("accepts each plain press", () => {
    for (const type of [
      "ready",
      "labs",
      "prev",
      "next",
      "continue",
      "run",
      "task",
      "back",
      "sides",
      "answer",
      "link",
      "tipClose",
      "serverStop",
      "ask",
      "askSend",
      "askClose",
      "askOpen",
    ])
      assert.deepEqual(parsed({ type }), { type });
  });

  it("ignores an unknown or malformed one", () => {
    const known = [1, 2];
    for (const type of ["restore", "compare"])
      assert.deepEqual(parsed({ type, n: 2 }, known), { type, n: 2 });
    for (const n of [0, 1])
      assert.deepEqual(parsed({ type: "jump", n }, known, 2), {
        type: "jump",
        n,
      });
    for (const bad of [
      null,
      "x",
      5,
      {},
      { type: "boom" },
      { type: "draw" },
      { type: "serverStart" },
      { type: "lessons" },
      { type: "view", n: 2 },
      { type: "restore" },
      { type: "restore", n: 9 },
      { type: "compare", n: 9 },
      { type: "restore", n: 1.5 },
      { type: "compare", n: "1" },
      { type: "restore", n: NaN },
      { type: "jump" },
      { type: "jump", n: -1 },
      { type: "jump", n: 2 },
      { type: "jump", n: 0.5 },
      { type: "jump", n: "0" },
      { type: "askText", text: 5 },
      { type: "askCode", on: "yes" },
      { type: "askText", text: "x".repeat(5_001) },
      { type: "draft", input: 1 },
      { type: "size", width: "wide", windowWidth: 1 },
      { type: "size", width: 1 },
    ])
      assert.equal(parsed(bad, known, 2), undefined, JSON.stringify(bad));
  });

  it("accepts a size, the post being typed, and what is in the request boxes", () => {
    assert.deepEqual(parsed({ type: "size", width: 290, windowWidth: 1452 }), {
      type: "size",
      width: 290,
      windowWidth: 1452,
    });
    assert.deepEqual(parsed({ type: "askText", text: "hi" }), {
      type: "askText",
      text: "hi",
    });
    const input = { method: "POST", path: "/a", body: "b" };
    assert.deepEqual(parsed({ type: "send", input }), { type: "send", input });
    assert.deepEqual(parsed({ type: "draft", input, open: true }), {
      type: "draft",
      input,
      open: true,
    });
  });

  it("an unsendable request becomes a refused message, not nothing", () => {
    for (const input of [
      { method: "PUT", path: "/", body: "" },
      { method: "GET", path: "http://evil.example/", body: "" },
      { method: "GET", path: "evil", body: "" },
      null,
      "x",
      undefined,
    ])
      assert.deepEqual(parsed({ type: "send", input }), { type: "refused" });
  });
});

describe("lab page: a press that takes a moment", () => {
  const presses: [string, Partial<LabModel>, string][] = [
    [
      '[data-type="answer"]',
      { help: { hints: [], answer: { state: "ready" } } },
      "Opening…",
    ],
    [
      '[data-type="ask"]',
      { ask: { canAsk: true, open: false, text: "" } },
      "Opening…",
    ],
    ['[data-type="compare"]', { attempts: tries }, "Opening…"],
    [
      '[data-type="restore"]',
      { attempts: tries, viewing: 1 },
      "Putting it back…",
    ],
    ['[data-type="askSend"]', { ask: asking }, "Posting…"],
    ["#send", { request }, ""],
  ];
  for (const [selector, model, words] of presses)
    it(`${selector} shows at once, is sent once, and is free again after a draw`, () => {
      const p = page();
      p.draw(model);
      p.click(selector);
      p.click(selector);
      assert.equal(p.posted().length, 1);
      assert.equal(p.$(selector).getAttribute("aria-busy"), "true");
      if (words) assert.ok(p.$(selector).textContent.includes(words));
      p.draw(model);
      assert.equal(p.$(selector).getAttribute("aria-busy"), null);
      p.click(selector);
      assert.equal(p.posted().length, 2);
    });

  it("Run is not held up by an answer that is still loading", () => {
    const p = page();
    p.draw({ help: { hints: [], answer: { state: "ready" } } });
    p.click('[data-type="answer"]');
    p.click("#run");
    assert.deepEqual(p.posted(), [{ type: "answer" }, { type: "run" }]);
  });

  it("Ctrl+Enter in the post box posts once", () => {
    const p = page();
    p.draw({ ask: asking });
    p.key(p.$("#askText"), { key: "Enter", ctrlKey: true });
    p.key(p.$("#askText"), { key: "Enter", ctrlKey: true });
    assert.deepEqual(p.posted(), [{ type: "askSend" }]);
  });

  it("the site's answer to a local pass keeps the picked check, the scroll and the focus", () => {
    const p = page();
    p.draw({ state: finished(1, 5, "checking") });
    p.click('[data-pick="2"]');
    p.scroll('[data-pane="results"]', 40);
    p.draw({ state: finished(1, 5, "confirmed") });
    assert.deepEqual(picked(p), ["2", "2"]);
    assert.equal(p.$('[data-pane="results"]').scrollTop, 40);
    assert.equal(p.doc.activeElement, p.$('[data-pick="2"]'));
    assert.equal(p.said(), "Lab passed");
  });
});

describe("lab page: clues from the class", () => {
  const one = {
    id: "a",
    who: "Meera",
    at: "2026-01-01T00:00:00Z",
    text: "Print it.",
    code: "x",
    kind: "clue" as const,
    likes: 1,
    liked: false,
    replies: 2,
    locked: false,
    draft: "",
  };
  const clues = (over: object = {}): Partial<LabModel> => ({
    clues: {
      state: "ready",
      list: [],
      more: false,
      signedOut: false,
      canClue: true,
      canAsk: true,
      ...over,
    },
  });
  const loads = (p: ReturnType<typeof page>) =>
    p.posted().filter((m) => (m as { type: string }).type === "load");

  it("asks for them only once Help is on screen", () => {
    const p = page();
    p.draw(clues({ state: "idle" }));
    assert.deepEqual(loads(p), []);
    p.click('[data-tab="help"]');
    assert.deepEqual(loads(p), [{ type: "load", id: "clues" }]);
    p.draw(clues({ state: "loading" }));
    assert.equal(loads(p).length, 1);
  });

  it("asks for the replies only once they are opened, and keeps them open", () => {
    const p = page();
    p.draw(clues({ list: [one] }));
    p.click('[data-tab="help"]');
    p.click('[data-open="code-a"]');
    const replies = () =>
      loads(p).filter((m) => (m as { id: string }).id === "a");
    assert.deepEqual(replies(), []);
    p.click('[data-open="re-a"]');
    assert.equal(replies().length, 1);
    p.draw(clues({ list: [{ ...one, thread: [] }] }));
    assert.equal(p.$("#re-a").hidden, false);
    assert.equal(replies().length, 1);
  });

  it("asks again when Help or the replies are opened again: there may be an answer", () => {
    const p = page();
    p.draw(clues({ list: [{ ...one, thread: [] }] }));
    p.click('[data-tab="help"]');
    p.click('[data-open="re-a"]');
    p.click('[data-open="re-a"]');
    p.click('[data-tab="task"]');
    p.click('[data-tab="help"]');
    assert.deepEqual(loads(p), [
      { type: "load", id: "clues" },
      { type: "load", id: "a" },
      { type: "load", id: "clues" },
    ]);
  });

  it("the keyboard never goes from Show more to Run", () => {
    const p = page();
    p.draw(clues({ list: [one], more: true }));
    p.click('[data-tab="help"]');
    p.click('[data-type="clues"]');
    p.draw(clues({ list: [one] }));
    assert.equal(p.doc.activeElement, p.$('[data-tab="help"][aria-pressed]'));
  });

  it("a reply is told as typed, kept over a draw, and gone from the box once sent", () => {
    const p = page();
    const open = (over: object = {}) =>
      p.draw(clues({ list: [{ ...one, thread: [], ...over }] }));
    open();
    p.click('[data-tab="help"]');
    p.click('[data-open="re-a"]');
    p.type("#reply-a", "It help", 4);
    open();
    assert.equal(p.$("#reply-a").value, "It help");
    assert.equal(p.$("#reply-a").selectionStart, 4);
    p.click('[data-type="reply"]');
    p.click('[data-type="reply"]');
    assert.deepEqual(p.posted().slice(-2), [
      { type: "replyText", id: "a", text: "It help" },
      { type: "reply", id: "a" },
    ]);
    open({ draft: "" });
    assert.equal(p.$("#reply-a").value, "");
  });

  it("Helpful names its clue; back from sharing, the keyboard is on Share a clue", () => {
    const p = page();
    p.draw(clues({ list: [one] }));
    p.click('[data-tab="help"]');
    p.click('[data-type="like"]');
    assert.deepEqual(p.posted().at(-1), { type: "like", id: "a" });
    p.click('[data-type="clue"]');
    p.draw({ ...clues(), ask: { ...asking, kind: "clue" } });
    p.click('[data-type="askSend"]');
    p.draw(
      clues({ list: [one], told: { n: 1, words: "Your clue is shared." } }),
    );
    assert.equal(tab(p), "help");
    assert.equal(p.doc.activeElement, p.$('[data-type="clue"]'));
    assert.equal(p.said(), "Your clue is shared.");
  });

  it("takes only messages of its own shape", () => {
    assert.deepEqual(parseLabMessage({ type: "like", id: "a" }, [], 0), {
      type: "like",
      id: "a",
    });
    for (const bad of [
      { type: "like" },
      { type: "load", id: 4 },
      { type: "replyText", id: "a" },
      { type: "replyText", id: "a", text: "x".repeat(5001) },
    ])
      assert.equal(parseLabMessage(bad, [], 0), undefined);
  });
});
