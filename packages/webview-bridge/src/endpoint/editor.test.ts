/// <reference types="node" />
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { DefaultNativeTransport } from "../transport/native-transport.ts";
import { EditorEndpoint, isEditorEmbed, onEditorTheme } from "./editor.ts";

const PANEL = "vscode-webview://5e1f";
const CHANNEL = "veolms-editor";

type Listener = (event: {
  data: unknown;
  origin: string;
  source: unknown;
}) => void;

/** A page inside an editor panel: `parent` records what the page posts to it. */
function makeFrame(search = "?embed=editor") {
  const posted: { message: unknown; targetOrigin: string }[] = [];
  const parent = {
    postMessage: (message: unknown, targetOrigin: string) =>
      posted.push({ message, targetOrigin }),
  };
  const listeners = new Set<Listener>();
  const win = {
    parent,
    location: { search },
    addEventListener: (_type: string, listener: Listener) =>
      listeners.add(listener),
    removeEventListener: (_type: string, listener: Listener) =>
      listeners.delete(listener),
  };
  const deliver = (data: unknown, origin = PANEL, source: unknown = parent) => {
    for (const listener of [...listeners]) listener({ data, origin, source });
  };
  return {
    win: win as unknown as Window,
    posted,
    deliver,
    listeners,
    parent,
  };
}

const hello = { channel: CHANNEL, type: "hello" };
const wrap = (data: string) => ({ channel: CHANNEL, type: "message", data });

describe("isEditorEmbed", () => {
  it("is on only for ?embed=editor inside a frame", () => {
    assert.equal(isEditorEmbed(makeFrame().win), true);
    assert.equal(isEditorEmbed(makeFrame("").win), false);
    assert.equal(isEditorEmbed(makeFrame("?embed=other").win), false);
    assert.equal(isEditorEmbed(makeFrame("?embed=editor2").win), false);
    const top = makeFrame();
    (top.win as unknown as { parent: unknown }).parent = top.win;
    assert.equal(isEditorEmbed(top.win), false);
  });

  it("stays decided once made, even when the address loses the param", () => {
    const frame = makeFrame();
    assert.equal(isEditorEmbed(frame.win), true);
    (frame.win as unknown as { location: { search: string } }).location = {
      search: "",
    };
    assert.equal(isEditorEmbed(frame.win), true);
  });
});

describe("EditorEndpoint", () => {
  it("is available only in embed mode", () => {
    assert.equal(EditorEndpoint.isAvailable(makeFrame().win), true);
    assert.equal(EditorEndpoint.isAvailable(makeFrame("").win), false);
  });

  it("holds messages until the panel says hello, then answers and sends them", () => {
    const { win, posted, deliver } = makeFrame();
    const endpoint = new EditorEndpoint("NativeBridge", win);
    const received: string[] = [];
    endpoint.onMessage((message) => received.push(message));

    endpoint.postMessage("init-request");
    assert.deepEqual(posted, []);

    deliver(hello);
    assert.deepEqual(posted, [
      { message: { channel: CHANNEL, type: "ready" }, targetOrigin: PANEL },
      { message: wrap("init-request"), targetOrigin: PANEL },
    ]);

    deliver(wrap("init-reply"));
    assert.deepEqual(received, ["init-reply"]);
    assert.equal(endpoint.platform, "editor");
  });

  it("sends every message to the recorded origin, never to *", () => {
    const { win, posted, deliver } = makeFrame();
    const endpoint = new EditorEndpoint("NativeBridge", win);
    deliver(hello);
    endpoint.postMessage("a");
    endpoint.postMessage("b");
    assert.equal(posted.length, 3);
    for (const { targetOrigin } of posted) assert.equal(targetOrigin, PANEL);
  });

  it("ignores a hello or message from another origin, scheme or source", () => {
    const { win, posted, deliver, parent } = makeFrame();
    const endpoint = new EditorEndpoint("NativeBridge", win);
    const received: string[] = [];
    endpoint.onMessage((message) => received.push(message));
    endpoint.postMessage("queued");

    deliver(hello, "https://evil.example");
    deliver(hello, "vscode-file://x");
    deliver(hello, "null");
    deliver(hello, "vscode-webview:");
    deliver(hello, PANEL, { postMessage: () => {} }); // not window.parent
    deliver(hello, PANEL, null);
    assert.deepEqual(posted, []);

    deliver(hello);
    assert.equal(posted.length, 2);

    // Paired: a message from a different panel origin, or another source, is dropped.
    deliver(wrap("from-other-panel"), "vscode-webview://other");
    deliver(wrap("from-other-origin"), "https://evil.example");
    deliver(wrap("from-other-source"), PANEL, { postMessage: () => {} });
    deliver({ channel: "else", type: "message", data: "x" });
    deliver({ channel: CHANNEL, type: "message", data: 5 });
    deliver("init-reply");
    deliver(hello, "vscode-webview://other");
    assert.deepEqual(received, []);
    assert.equal(posted.length, 2);

    deliver(wrap("good"), PANEL, parent);
    assert.deepEqual(received, ["good"]);
  });

  it("keeps the recorded origin when a new endpoint is made for the same page", () => {
    const { win, posted, deliver } = makeFrame();
    const first = new EditorEndpoint("NativeBridge", win);
    deliver(hello);
    first.dispose();

    const second = new EditorEndpoint("NativeBridge", win);
    second.postMessage("again");
    assert.deepEqual(posted.at(-1), {
      message: wrap("again"),
      targetOrigin: PANEL,
    });
  });

  it("stops listening and refuses to post once disposed", () => {
    const { win, deliver, listeners } = makeFrame();
    const endpoint = new EditorEndpoint("NativeBridge", win);
    const received: string[] = [];
    endpoint.onMessage((message) => received.push(message));
    deliver(hello);
    endpoint.dispose();

    assert.equal(listeners.size, 0);
    deliver(wrap("late"));
    assert.deepEqual(received, []);
    assert.throws(() => endpoint.postMessage("x"), /disposed/);
  });
});

describe("onEditorTheme", () => {
  const theme = (data: unknown) => ({ channel: CHANNEL, type: "theme", data });
  const dark = { kind: "dark", vars: { "--vscode-foreground": "#ccc" } };

  it("hands the panel's theme to listeners, and the last one to a late listener", () => {
    const { win, deliver } = makeFrame();
    new EditorEndpoint("NativeBridge", win);
    deliver(hello);
    const early: unknown[] = [];
    onEditorTheme((t) => early.push(t), win);
    assert.deepEqual(early, []);

    deliver(theme(dark));
    assert.deepEqual(early, [dark]);

    const late: unknown[] = [];
    const off = onEditorTheme((t) => late.push(t), win);
    assert.deepEqual(late, [dark]);

    off();
    deliver(theme({ kind: "light", vars: {} }));
    assert.equal(late.length, 1);
    assert.equal(early.length, 2);
  });

  it("ignores a theme before hello, from another origin or source", () => {
    const { win, deliver } = makeFrame();
    new EditorEndpoint("NativeBridge", win);
    const seen: unknown[] = [];
    onEditorTheme((t) => seen.push(t), win);

    deliver(theme(dark)); // not paired yet
    deliver(hello);
    deliver(theme(dark), "vscode-webview://other");
    deliver(theme(dark), "https://evil.example");
    deliver(theme(dark), PANEL, { postMessage: () => {} });
    assert.deepEqual(seen, []);
  });

  it("drops a malformed theme", () => {
    const { win, deliver } = makeFrame();
    new EditorEndpoint("NativeBridge", win);
    deliver(hello);
    const seen: unknown[] = [];
    onEditorTheme((t) => seen.push(t), win);

    deliver(theme(undefined));
    deliver(theme(null));
    deliver(theme("dark"));
    deliver(theme({ kind: 3, vars: {} }));
    deliver(theme({ kind: "dark" }));
    deliver(theme({ kind: "dark", vars: null }));
    deliver(theme({ kind: "dark", vars: { a: 1 } }));
    deliver(theme({ kind: "dark", vars: ["x"] }));
    assert.deepEqual(seen, []);
  });
});

/**
 * React (dev build) logs changed props by walking nested objects with `for...in`
 * and reading `$$typeof`. Reaching the page's own window that way reads
 * `window.parent`, which throws inside the panel (cross-origin).
 */
function walk(value: unknown, depth = 6, seen = new Set<unknown>()): void {
  if (value === null || typeof value !== "object" || seen.has(value)) return;
  seen.add(value);
  void (value as { $$typeof?: unknown }).$$typeof;
  if (depth === 0) return;
  for (const key in value) walk((value as never)[key], depth - 1, seen);
  if (value instanceof Set || value instanceof Map) {
    for (const item of value) walk(item, depth - 1, seen);
  }
}

describe("walking the endpoint like React's dev logging", () => {
  it("never reaches the page's window", () => {
    const { win } = makeFrame();
    Object.defineProperty(win, "parent", {
      enumerable: true,
      get() {
        throw new DOMException("cross-origin", "SecurityError");
      },
    });
    const endpoint = new EditorEndpoint("NativeBridge", win);
    endpoint.onMessage(() => {});
    assert.doesNotThrow(() => walk(endpoint));
    assert.doesNotThrow(() => walk(new DefaultNativeTransport(endpoint)));
  });
});
