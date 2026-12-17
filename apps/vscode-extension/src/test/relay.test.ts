import assert from "node:assert/strict";
import { createContext, runInContext } from "node:vm";
import { describe, it } from "node:test";

import {
  createBridgeHost,
  platformOf,
  type PlatformInfo,
} from "../bridge-host.ts";
import { OpenFileError } from "../open-file.ts";
import { relayScript } from "../webview-script.ts";

const SITE = "https://learn.example.com";
const CHANNEL = "veolms-editor";
/** The webview's own origin, which VS Code gives the extension's messages. */
const WEBVIEW = "vscode-webview://abc";

/** Runs the script the panel ships, in a page made of fakes. */
function page(site = SITE) {
  type Listener = (event: {
    source: unknown;
    origin: string;
    data: unknown;
  }) => void;
  const toPage: { message: any; targetOrigin: string }[] = [];
  const toHost: any[] = [];
  const listeners: Record<string, Listener[]> = {};
  const frameListeners: Record<string, (() => void)[]> = {};
  const intervals = new Map<number, () => void>();
  let nextInterval = 1;
  const contentWindow = {
    postMessage: (message: unknown, targetOrigin: string) =>
      void toPage.push({ message, targetOrigin }),
  };
  const host = { name: "the webview host" };
  const frame = {
    contentWindow,
    addEventListener: (type: string, fn: () => void) =>
      void (frameListeners[type] ??= []).push(fn),
  };
  let time = 0;
  const window = {
    parent: host,
    location: { origin: WEBVIEW },
    addEventListener: (type: string, fn: Listener) =>
      void (listeners[type] ??= []).push(fn),
    setInterval: (fn: () => void) => {
      intervals.set(nextInterval, fn);
      return nextInterval++;
    },
    clearInterval: (id: number) => void intervals.delete(id),
  };
  const sandbox = createContext({
    window,
    document: { getElementById: () => frame },
    acquireVsCodeApi: () => ({
      postMessage: (message: unknown) => void toHost.push(message),
    }),
    Date: { now: () => time },
    JSON,
  });
  runInContext(relayScript(site), sandbox);
  return {
    toPage,
    toHost,
    contentWindow,
    host,
    send: (event: { source: unknown; origin: string; data: unknown }) => {
      for (const fn of listeners["message"] ?? []) fn(event);
    },
    tick: (ms = 400) => {
      time += ms;
      for (const fn of [...intervals.values()]) fn();
    },
    helloing: () => intervals.size > 0,
    loadFrame: () => {
      for (const fn of frameListeners["load"] ?? []) fn();
    },
  };
}

describe("the panel's relay script", () => {
  it("says hello to the page at once and then every 400 ms until it says ready", () => {
    const p = page();
    const hellos = () => p.toPage.filter((m) => m.message.type === "hello");
    assert.equal(hellos().length, 1);
    p.tick();
    p.tick();
    assert.equal(hellos().length, 3);
    p.send({
      source: p.contentWindow,
      origin: SITE,
      data: { channel: CHANNEL, type: "ready" },
    });
    assert.equal(p.helloing(), false);
    p.tick();
    assert.equal(hellos().length, 3);
  });

  it("slows to one hello every 2 seconds after 10 seconds, and never gives up", () => {
    const p = page();
    for (let i = 0; i < 26; i++) p.tick(); // 10.4 s
    const hellos = () => p.toPage.filter((m) => m.message.type === "hello");
    const before = hellos().length;
    for (let i = 0; i < 25; i++) p.tick(); // 10 s more
    assert.equal(hellos().length - before, 5);
    assert.equal(p.helloing(), true);
  });

  it("pairs with a page that answers only after 15 seconds", () => {
    const p = page();
    for (let i = 0; i < 38; i++) p.tick(); // 15.2 s
    assert.equal(p.helloing(), true);
    p.send({
      source: p.contentWindow,
      origin: SITE,
      data: { channel: CHANNEL, type: "ready" },
    });
    assert.equal(p.helloing(), false);
  });

  it("starts saying hello again when the frame loads a new document", () => {
    const p = page();
    p.send({
      source: p.contentWindow,
      origin: SITE,
      data: { channel: CHANNEL, type: "ready" },
    });
    assert.equal(p.helloing(), false);
    p.loadFrame();
    assert.equal(p.helloing(), true);
  });

  it("posts to the page only with the site's origin as target, never *", () => {
    const p = page();
    p.send({
      source: p.host,
      origin: "vscode-webview://abc",
      data: { kind: "toPage", data: '{"type":"reply"}' },
    });
    p.tick();
    assert.ok(p.toPage.length >= 2);
    for (const sent of p.toPage) assert.equal(sent.targetOrigin, SITE);
    assert.ok(
      p.toPage.some(
        (m) =>
          m.message.type === "message" && m.message.data === '{"type":"reply"}',
      ),
    );
  });

  it("passes on the extension's reply, which VS Code sends from the webview's own origin and not from window.parent", () => {
    const p = page();
    for (const source of [null, { another: "window" }]) {
      p.send({
        source,
        origin: WEBVIEW,
        data: { kind: "toPage", data: '{"type":"reply"}' },
      });
    }
    assert.equal(
      p.toPage.filter((m) => m.message.type === "message").length,
      2,
    );
  });

  it("does not pass on a toPage message from any other origin", () => {
    const p = page();
    for (const origin of ["vscode-webview://other", "https://evil.example"])
      p.send({
        source: p.host,
        origin,
        data: { kind: "toPage", data: "x" },
      });
    assert.equal(
      p.toPage.filter((m) => m.message.type === "message").length,
      0,
    );
  });

  it("passes a page's message to the extension", () => {
    const p = page();
    p.send({
      source: p.contentWindow,
      origin: SITE,
      data: { channel: CHANNEL, type: "message", data: '{"id":"1"}' },
    });
    // Through JSON: the script runs in its own realm, so its objects are not this realm's.
    assert.deepEqual(JSON.parse(JSON.stringify(p.toHost)), [
      { kind: "page", data: '{"id":"1"}' },
    ]);
  });

  it("ignores a message from the page's window with another origin", () => {
    const p = page();
    p.send({
      source: p.contentWindow,
      origin: "https://evil.example.com",
      data: { channel: CHANNEL, type: "message", data: "x" },
    });
    p.send({
      source: p.contentWindow,
      origin: "https://learn.example.com.evil.example",
      data: { channel: CHANNEL, type: "ready" },
    });
    assert.deepEqual(p.toHost, []);
    assert.equal(p.helloing(), true);
  });

  it("ignores a message from any window that is not the page or the host", () => {
    const p = page();
    p.send({
      source: { another: "frame inside the page" },
      origin: SITE,
      data: { channel: CHANNEL, type: "message", data: "x" },
    });
    p.send({
      source: { another: "frame inside the page" },
      origin: SITE,
      data: { kind: "toPage", data: "x" },
    });
    p.send({
      source: null,
      origin: SITE,
      data: { channel: CHANNEL, type: "message", data: "x" },
    });
    assert.deepEqual(p.toHost, []);
    assert.equal(
      p.toPage.filter((m) => m.message.type === "message").length,
      0,
    );
  });

  it("ignores another channel, a missing channel and non-string data", () => {
    const p = page();
    for (const data of [
      { channel: "other", type: "message", data: "x" },
      { type: "message", data: "x" },
      { channel: CHANNEL, type: "message", data: { not: "a string" } },
      { channel: CHANNEL, type: "message" },
      { channel: CHANNEL, type: "unknown", data: "x" },
      "veolms-editor",
      null,
    ])
      p.send({ source: p.contentWindow, origin: SITE, data });
    assert.deepEqual(p.toHost, []);
    assert.equal(p.helloing(), true);
  });

  it("does not let the page start a host message of its own kind", () => {
    const p = page();
    p.send({
      source: p.contentWindow,
      origin: SITE,
      data: { kind: "toPage", data: "x" },
    });
    assert.equal(
      p.toPage.filter((m) => m.message.type === "message").length,
      0,
    );
  });

  it("writes the site origin into the script as data, not as code", () => {
    const script = relayScript('https://x.example"</script><script>alert(1)');
    assert.ok(!script.includes("</script>"));
  });
});

const PLATFORM: PlatformInfo = { name: "VSCODE", version: "1.96.0" };

function host(
  openFile: (path: unknown, content: unknown) => Promise<void> = async () => {},
) {
  const bridge = createBridgeHost({
    platform: () => PLATFORM,
    openFile,
    readLabFiles: async () => ({ files: [], ignoredEdits: false }),
    labResult: async () => {},
    runLab: async () => {},
  });
  const ask = async (message: unknown) => {
    const reply = await bridge.handle(
      typeof message === "string" ? message : JSON.stringify(message),
    );
    return reply === undefined ? undefined : JSON.parse(reply);
  };
  const init = () =>
    ask({
      type: "request",
      operation: "init",
      id: "i1",
      protocolVersion: 1,
      payload: {
        bridgeName: "NativeBridge",
        clientVersion: "0.2.0",
        sessionId: "s1",
      },
    });
  return { ask, init };
}

const invoke = (path: string, args: unknown[] = []) => ({
  type: "request",
  operation: "invoke",
  id: "r1",
  payload: { path, args, sessionId: "s1" },
});

describe("the bridge host", () => {
  it("answers init with only the six capabilities it offers", async () => {
    const { init } = host();
    const reply = await init();
    assert.equal(reply.status, "success");
    assert.equal(reply.id, "i1");
    assert.equal(reply.result.protocolVersion, 1);
    assert.deepEqual(
      reply.result.capabilities.map((c: { path: string }) => c.path).sort(),
      [
        "editor",
        "editor:labResult",
        "editor:openFile",
        "editor:platform",
        "editor:readLabFiles",
        "editor:runLab",
      ],
    );
    assert.equal(reply.result.sessionId, "s1");
  });

  it("refuses another protocol version", async () => {
    const { ask } = host();
    const reply = await ask({
      type: "request",
      operation: "init",
      id: "i2",
      protocolVersion: 2,
      payload: {},
    });
    assert.equal(reply.status, "error");
  });

  it("answers editor:platform with the editor's name and version", async () => {
    const { ask, init } = host();
    await init();
    const reply = await ask(invoke("editor:platform"));
    assert.equal(reply.status, "success");
    assert.deepEqual(reply.result, { name: "VSCODE", version: "1.96.0" });
  });

  it("opens a file for editor:openFile and says so with an ack", async () => {
    const calls: unknown[][] = [];
    const { ask, init } = host(async (...args) => void calls.push(args));
    await init();
    const reply = await ask(invoke("editor:openFile", ["a.js", "x"]));
    assert.equal(reply.status, "ack");
    assert.deepEqual(calls, [["a.js", "x"]]);
  });

  it("turns a refused file into an error reply with the plain message", async () => {
    const { ask, init } = host(async () => {
      throw new OpenFileError("That path is not allowed.");
    });
    await init();
    const reply = await ask(invoke("editor:openFile", ["../a.js", "x"]));
    assert.equal(reply.status, "error");
    assert.equal(reply.error.message, "That path is not allowed.");
  });

  it("keeps the text of any other failure (it may hold a local path) from the page", async () => {
    const { ask, init } = host(async () => {
      throw new Error(
        "EACCES: permission denied, open 'C:\\Users\\me\\VeoLMS\\x.js'",
      );
    });
    await init();
    const reply = await ask(invoke("editor:openFile", ["a.js", "x"]));
    assert.equal(reply.status, "error");
    assert.ok(!JSON.stringify(reply).includes("Users"));
  });

  it("refuses editor:openFile without two string arguments", async () => {
    const calls: unknown[][] = [];
    const { ask, init } = host(async (...args) => void calls.push(args));
    await init();
    for (const args of [
      [],
      ["a.js"],
      [1, "x"],
      ["a.js", 2],
      ["a.js", "x", "y"],
    ])
      assert.equal(
        (await ask(invoke("editor:openFile", args))).status,
        "error",
      );
    assert.deepEqual(calls, []);
  });

  it("answers no other path, however it is spelled", async () => {
    const calls: unknown[][] = [];
    const { ask, init } = host(async (...args) => void calls.push(args));
    await init();
    for (const path of [
      "editor",
      "editor:run",
      "editor:openFile:x",
      "Editor:openFile",
      "systemBars:hideStatusBar",
      "nativeBridge:openUrl",
      "__proto__",
      "constructor",
      "",
    ]) {
      const reply = await ask(invoke(path, ["a.js", "x"]));
      assert.equal(reply.status, "error", path);
    }
    assert.deepEqual(calls, []);
  });

  it("answers no get or set at all", async () => {
    const { ask, init } = host();
    await init();
    for (const operation of ["get", "set"])
      assert.equal(
        (
          await ask({
            type: "request",
            operation,
            id: "g1",
            payload: { path: "editor:platform", value: 1 },
          })
        ).status,
        "error",
      );
  });

  it("answers nothing for an invoke before init", async () => {
    const calls: unknown[][] = [];
    const { ask } = host(async (...args) => void calls.push(args));
    const reply = await ask(invoke("editor:openFile", ["a.js", "x"]));
    assert.equal(reply.status, "error");
    assert.deepEqual(calls, []);
  });

  it("drops what is not a request: bad JSON, no id, a reply or an event", async () => {
    const { ask, init } = host();
    await init();
    assert.equal(await ask("{not json"), undefined);
    assert.equal(await ask("null"), undefined);
    assert.equal(await ask({ type: "request", operation: "init" }), undefined);
    assert.equal(
      await ask({ type: "reply", id: "x", operation: "invoke", status: "ack" }),
      undefined,
    );
    assert.equal(await ask({ type: "event", name: "x" }), undefined);
  });

  it("drops a message over 2 MB", async () => {
    const { ask, init } = host();
    await init();
    assert.equal(
      await ask(
        JSON.stringify(
          invoke("editor:openFile", ["a.js", "x".repeat(2_100_000)]),
        ),
      ),
      undefined,
    );
  });
});

describe("platformOf", () => {
  it("tells Antigravity from VS Code by the editor's name", () => {
    assert.deepEqual(platformOf("Antigravity", "1.96.0"), {
      name: "ANTIGRAVITY",
      version: "1.96.0",
    });
    assert.deepEqual(platformOf("Visual Studio Code", "1.96.0"), {
      name: "VSCODE",
      version: "1.96.0",
    });
    assert.equal(platformOf("Cursor", "1.0.0").name, "VSCODE");
  });
});
