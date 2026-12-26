import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { runInNewContext } from "node:vm";

import type { Attempt } from "../attempts.ts";
import { stripHtml, type StripModel } from "../strip-html.ts";

const idle: StripModel["state"] = { phase: "idle" };
const base = (over: Partial<StripModel> = {}): StripModel => ({
  title: "T",
  task: "Do it.",
  state: idle,
  attempts: [] as Attempt[],
  mac: false,
  logo: "",
  checks: [],
  ...over,
});
const request: StripModel["request"] = {
  running: true,
  listening: true,
  port: 4000,
  method: "GET",
  path: "/",
  body: "",
};
const ask = (over: Partial<NonNullable<StripModel["ask"]>> = {}) => ({
  canAsk: true,
  open: true,
  text: "My post",
  ...over,
});

type Handler = (e: Record<string, unknown>) => void;
interface FakeEl {
  id: string;
  value: string;
  hidden: boolean;
  disabled: boolean;
  open: boolean;
  readOnly: boolean;
  listeners: Record<string, Handler>;
  focused: number;
  dataset: { type?: string; n?: string };
  addEventListener(name: string, fn: Handler): void;
  closest(): FakeEl | null;
  focus(): void;
  setSelectionRange(): void;
}
const el = (id: string, over: Partial<FakeEl> = {}): FakeEl => ({
  id,
  value: "",
  hidden: false,
  disabled: false,
  open: false,
  readOnly: false,
  listeners: {},
  focused: 0,
  dataset: {},
  addEventListener(name, fn) {
    this.listeners[name] = fn;
  },
  closest() {
    return this.dataset.type ? this : null;
  },
  focus() {
    this.focused++;
  },
  setSelectionRange() {},
  ...over,
});

/** Runs the page script of `model` against a fake page. `state` is what VS Code kept from the page before. */
function page(model: StripModel, state: Record<string, unknown> = {}) {
  const posted: unknown[] = [];
  let kept: Record<string, unknown> | undefined = state;
  const els = new Map<string, FakeEl>();
  const html = stripHtml(model, "N0NCE", "vscode-resource:");
  for (const id of ["req", "method", "path", "body", "send", "askText"])
    if (html.includes(`id="${id}"`))
      els.set(
        id,
        el(id, {
          value: id === "method" ? "GET" : id === "path" ? "/" : "",
          readOnly: id === "askText" && !!model.ask?.busy,
        }),
      );
  // The page's buttons, as far as the script looks at them.
  const buttons = [
    ...html.matchAll(
      /<button[^>]*?data-type="(\w+)"(?: data-n="(\d+)")?[^>]*>/g,
    ),
  ].map(([tag, type, n]) =>
    el("", {
      dataset: { type, ...(n !== undefined && { n }) },
      disabled: / disabled/.test(tag),
    }),
  );
  const run = /<button[^>]*id="run"[^>]*>/.exec(html)?.[0];
  if (run) els.set("run", el("run", { disabled: / disabled/.test(run) }));
  const listeners: Record<string, Handler[]> = {};
  const fire = (name: string, e: Record<string, unknown>) =>
    listeners[name]?.forEach((l) => l(e));
  const script = /<script nonce="N0NCE">([\s\S]*)<\/script>/.exec(html)![1]!;
  runInNewContext(script, {
    window: { innerWidth: 290, outerWidth: 1452 },
    clearTimeout,
    setTimeout,
    acquireVsCodeApi: () => ({
      postMessage: (m: unknown) => posted.push(m),
      getState: () => kept,
      setState: (s: Record<string, unknown>) => (kept = s),
    }),
    document: {
      addEventListener(name: string, fn: Handler) {
        (listeners[name] ??= []).push(fn);
      },
      getElementById: (id: string) => els.get(id) ?? null,
      querySelector: () => null,
      querySelectorAll: () => buttons,
    },
  });
  const press = (id: string, init: Record<string, unknown>) => {
    const stopped: string[] = [];
    // The request box listens once on the whole box (the event bubbles up to it).
    const listener =
      els.get(id)!.listeners.keydown ?? els.get("req")?.listeners.keydown;
    listener?.({
      target: els.get(id),
      preventDefault: () => stopped.push("preventDefault"),
      stopPropagation: () => stopped.push("stopPropagation"),
      ...init,
    });
    return stopped;
  };
  /** A key with the keyboard somewhere in the page, outside the boxes. */
  const key = (init: Record<string, unknown>) => {
    const stopped: string[] = [];
    fire("keydown", {
      preventDefault: () => stopped.push("preventDefault"),
      stopPropagation: () => stopped.push("stopPropagation"),
      ...init,
    });
    return stopped;
  };
  const button = (type: string, n?: string) =>
    buttons.find((b) => b.dataset.type === type && b.dataset.n === n)!;
  return {
    els,
    press,
    key,
    fire,
    button,
    buttons,
    /** What the learner's presses sent: the size each page sends on load is left out. */
    posted: () =>
      (JSON.parse(JSON.stringify(posted)) as { type: string }[]).filter(
        (m) => m.type !== "size",
      ),
    loaded: () => JSON.parse(JSON.stringify(posted)) as { type: string }[],
    state: () => kept,
  };
}

describe("lab strip page script: on load", () => {
  it("says once how wide the panel and the window are", () => {
    assert.deepEqual(page(base()).loaded(), [
      { type: "size", width: 290, windowWidth: 1452 },
    ]);
  });
});

describe("lab strip page script: keys in the request box", () => {
  const withBox = () => page(base({ request }));

  it("Ctrl+Enter in the body sends, and does not reach VS Code", () => {
    const p = withBox();
    const stopped = p.press("body", { key: "Enter", ctrlKey: true });
    assert.deepEqual(
      p.posted().map((m) => m.type),
      ["send"],
    );
    assert.deepEqual(stopped, ["preventDefault", "stopPropagation"]);
  });

  it("plain Enter in the body is a new line: nothing sent, nothing stopped", () => {
    const p = withBox();
    const stopped = p.press("body", { key: "Enter" });
    assert.deepEqual(p.posted(), []);
    assert.deepEqual(stopped, []);
  });

  it("Enter in the path sends", () => {
    const p = withBox();
    p.press("path", { key: "Enter" });
    assert.deepEqual(
      p.posted().map((m) => m.type),
      ["send"],
    );
  });

  it("the method list ignores Enter", () => {
    const p = withBox();
    p.press("method", { key: "Enter", ctrlKey: true });
    assert.deepEqual(p.posted(), []);
  });
});

describe("lab strip page script: the Ask about this check box", () => {
  it("Ctrl+Enter posts (the typing first), and never reaches VS Code, where it would run the check", () => {
    const p = page(base({ ask: ask() }));
    const stopped = p.press("askText", { key: "Enter", ctrlKey: true });
    assert.deepEqual(
      p.posted().map((m) => m.type),
      ["askText", "askSend"],
    );
    assert.deepEqual(stopped, ["preventDefault", "stopPropagation"]);
  });

  it("Cmd+Enter does the same", () => {
    const p = page(base({ ask: ask() }));
    p.press("askText", { key: "Enter", metaKey: true });
    assert.deepEqual(
      p.posted().map((m) => m.type),
      ["askText", "askSend"],
    );
  });

  it("while a post is going out, Ctrl+Enter sends nothing (still stopped)", () => {
    const p = page(base({ ask: ask({ busy: true }) }));
    const stopped = p.press("askText", { key: "Enter", ctrlKey: true });
    assert.deepEqual(p.posted(), []);
    assert.deepEqual(stopped, ["preventDefault", "stopPropagation"]);
  });

  it("plain Enter is a new line", () => {
    const p = page(base({ ask: ask() }));
    assert.deepEqual(p.press("askText", { key: "Enter" }), []);
    assert.deepEqual(p.posted(), []);
  });

  it("the box takes focus when it first opens, but not on a redraw after the learner left it", () => {
    const first = page(base({ ask: ask() }));
    assert.equal(first.els.get("askText")!.focused, 1);
    // Left the box (blur), then something redrew the strip.
    first.els.get("askText")!.listeners.blur!({});
    const redraw = page(base({ ask: ask() }), first.state()!);
    assert.equal(redraw.els.get("askText")!.focused, 0);
  });

  it("a redraw while the learner is still typing puts the caret back", () => {
    const first = page(base({ ask: ask() }));
    first.els.get("askText")!.listeners.keyup!({});
    const redraw = page(base({ ask: ask() }), first.state()!);
    assert.equal(redraw.els.get("askText")!.focused, 1);
  });

  it("after the post closes, the next time it opens it takes focus again", () => {
    const first = page(base({ ask: ask() }));
    const closed = page(base(), first.state()!);
    const again = page(base({ ask: ask() }), closed.state()!);
    assert.equal(again.els.get("askText")!.focused, 1);
  });
});

describe("lab strip page script: the request box's saved caret", () => {
  it("leaving a field forgets it, so a redraw does not give the caret back", () => {
    const p = page(base({ request }));
    const req = p.els.get("req")!;
    req.listeners.focusin!({ target: p.els.get("path") });
    assert.equal((p.state() as { f: string }).f, "path");
    req.listeners.focusout!({});
    const redraw = page(base({ request }), p.state()!);
    assert.equal(redraw.els.get("path")!.focused, 0);
  });

  it("a field still being typed in gets the caret back", () => {
    const p = page(base({ request }));
    p.els.get("req")!.listeners.focusin!({ target: p.els.get("body") });
    const redraw = page(base({ request }), p.state()!);
    assert.equal(redraw.els.get("body")!.focused, 1);
  });
});

describe("lab strip help column", () => {
  const help: StripModel["help"] = {
    hints: [
      { n: 1, body: "Use +" },
      { n: 2, left: 2 },
    ],
    answer: { state: "ready" },
    note: "A note.",
  };

  it("on a win offers the answer to compare, and still says why a click did nothing", () => {
    const out = stripHtml(
      base({ help, win: true }),
      "N0NCE",
      "vscode-resource:",
    );
    assert.match(out, /Compare with the answer/);
    assert.match(out, /A note\./);
    assert.doesNotMatch(out, /Use \+|Hint \d|See the answer/);
  });

  it("on a Node lab the request box sits above Ask the class about this", () => {
    const out = stripHtml(
      base({
        help,
        request,
        ask: ask({ open: false }),
      }),
      "N0NCE",
      "vscode-resource:",
    );
    assert.ok(out.indexOf("Send a request") > 0);
    assert.ok(
      out.indexOf("Send a request") < out.indexOf("Ask the class about this"),
    );
  });
});

const failed: StripModel["state"] = {
  phase: "stopped",
  message: "No.",
  link: { label: "Download Node.js", url: "https://nodejs.org" },
};

describe("lab strip page script: Ctrl+Enter in the panel", () => {
  for (const [name, init] of [
    ["Ctrl+Enter", { ctrlKey: true }],
    ["Cmd+Enter", { metaKey: true }],
  ] as const)
    it(`${name} runs the check from the page, and does not reach VS Code`, () => {
      const p = page(base());
      const stopped = p.key({ key: "Enter", ...init });
      assert.deepEqual(p.posted(), [{ type: "run" }]);
      assert.deepEqual(stopped, ["preventDefault", "stopPropagation"]);
    });

  it("plain Enter presses the button under the keyboard, as usual", () => {
    const p = page(base());
    assert.deepEqual(p.key({ key: "Enter" }), []);
    assert.deepEqual(p.posted(), []);
  });

  it("while a check runs, or with no Run button, the key is left alone", () => {
    for (const model of [
      base({ state: { phase: "running", done: 0, total: 1 } }),
      base({ ask: ask() }),
    ]) {
      const p = page(model);
      assert.deepEqual(p.key({ key: "Enter", ctrlKey: true }), []);
      assert.deepEqual(p.posted(), []);
    }
  });
});

describe("lab strip page script: the button keeps the keyboard over a redraw", () => {
  it("the focused button gets it back", () => {
    const first = page(base({ state: failed }));
    first.fire("focusin", { target: first.button("link") });
    const redraw = page(base({ state: failed }), first.state()!);
    assert.equal(redraw.button("link").focused, 1);
    assert.equal(redraw.button("lessons").focused, 0);
  });

  it("rows are told apart by their number", () => {
    const attempts = [
      { n: 1, passed: 0, total: 1, status: "waiting" as const, results: [] },
      { n: 2, passed: 0, total: 1, status: "waiting" as const, results: [] },
    ];
    const first = page(base({ viewing: 2, attempts }));
    first.fire("focusin", { target: first.button("restore", "2") });
    const same = page(base({ viewing: 2, attempts }), first.state()!);
    assert.equal(same.button("restore", "2").focused, 1);
    const other = page(base({ viewing: 1, attempts }), first.state()!);
    assert.equal(other.button("restore", "1").focused, 0);
  });

  it("leaving it forgets it: a redraw while the learner types in the editor takes nothing", () => {
    const first = page(base());
    first.fire("focusin", { target: first.button("lessons") });
    first.fire("focusout", {});
    const redraw = page(base(), first.state()!);
    assert.ok(redraw.buttons.every((b) => b.focused === 0));
  });

  it("a page that cannot focus it forgets it at once", () => {
    const first = page(base());
    first.fire("focusin", { target: first.button("run") });
    const running = page(
      base({ state: { phase: "running", done: 0, total: 1 } }),
      first.state()!,
    );
    const done = page(base(), running.state()!);
    assert.ok(done.buttons.every((b) => b.focused === 0));
  });
});
