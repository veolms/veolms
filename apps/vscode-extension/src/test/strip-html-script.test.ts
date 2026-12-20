import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { runInNewContext } from "node:vm";

import type { Attempt } from "../attempts.ts";
import { stripHtml, type StripModel } from "../strip-html.ts";

const idle: StripModel["state"] = { phase: "idle" };
const base = (over: Partial<StripModel> = {}): StripModel => ({
  kind: "Node.js",
  title: "T",
  task: "Do it.",
  state: idle,
  attempts: [] as Attempt[],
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
  addEventListener(name: string, fn: Handler): void;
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
  addEventListener(name, fn) {
    this.listeners[name] = fn;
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
  const script = /<script nonce="N0NCE">([\s\S]*)<\/script>/.exec(html)![1]!;
  runInNewContext(script, {
    clearTimeout,
    setTimeout,
    acquireVsCodeApi: () => ({
      postMessage: (m: unknown) => posted.push(m),
      getState: () => kept,
      setState: (s: Record<string, unknown>) => (kept = s),
    }),
    document: {
      addEventListener() {},
      getElementById: (id: string) => els.get(id) ?? null,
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
  return {
    els,
    press,
    posted: () => JSON.parse(JSON.stringify(posted)) as { type: string }[],
    state: () => kept,
  };
}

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

  it("on a win shows only the Nice work line", () => {
    const out = stripHtml(
      base({ help, win: true }),
      "N0NCE",
      "vscode-resource:",
    );
    assert.match(out, /Nice work\./);
    assert.doesNotMatch(out, /Hint \d|See the answer|A note\./);
  });

  it("on a Node lab the request box sits above Ask about this check", () => {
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
      out.indexOf("Send a request") < out.indexOf("Ask about this check"),
    );
  });
});
