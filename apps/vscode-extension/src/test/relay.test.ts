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
  const element = (className = "") => ({
    className,
    innerHTML: "",
    attrs: {} as Record<string, string>,
    setAttribute(name: string, value: string) {
      this.attrs[name] = value;
    },
  });
  const stage = element("loading");
  const chrome = element();
  const body = { className: "vscode-dark" };
  const documentElement = {};
  const cssVars: Record<string, string> = {};
  const observed: { target: unknown; callback: () => void }[] = [];
  class MutationObserver {
    callback: () => void;
    constructor(callback: () => void) {
      this.callback = callback;
    }
    observe(target: unknown) {
      observed.push({ target, callback: this.callback });
    }
  }
  const documentListeners: Record<string, ((event: any) => void)[]> = {};
  const window = {
    parent: host,
    location: { origin: WEBVIEW },
    MutationObserver,
    getComputedStyle: () => ({
      getPropertyValue: (name: string) => cssVars[name] ?? "",
    }),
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
    document: {
      getElementById: (id: string) =>
        ({ page: frame, stage, chrome })[id] as unknown,
      documentElement,
      body,
      addEventListener: (type: string, fn: (event: any) => void) =>
        void (documentListeners[type] ??= []).push(fn),
    },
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
    stage,
    chrome,
    body,
    cssVars,
    /** A change to the colours: what the page's MutationObserver would report. */
    themeChanged: () => {
      for (const callback of new Set(observed.map((o) => o.callback)))
        callback();
    },
    observed: () => observed.map((o) => o.target),
    documentElement,
    click: (target: unknown) => {
      const event = {
        target,
        prevented: false,
        preventDefault() {
          this.prevented = true;
        },
      };
      for (const fn of documentListeners["click"] ?? []) fn(event);
      return event;
    },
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

const ready = (p: ReturnType<typeof page>) =>
  p.send({
    source: p.contentWindow,
    origin: SITE,
    data: { channel: CHANNEL, type: "ready" },
  });
const themes = (p: ReturnType<typeof page>) =>
  p.toPage.filter((m) => m.message.type === "theme");

describe("the panel's relay script: the frame around the page", () => {
  it("sends the page the editor's colours once it is ready, to the site only", () => {
    const p = page();
    p.cssVars["--vscode-foreground"] = " #cccccc ";
    p.cssVars["--vscode-editor-background"] = "#1f1f1f";
    assert.equal(themes(p).length, 0);
    ready(p);
    assert.equal(themes(p).length, 1);
    const sent = themes(p)[0]!;
    assert.equal(sent.targetOrigin, SITE);
    const data = JSON.parse(JSON.stringify(sent.message));
    assert.equal(data.channel, CHANNEL);
    assert.equal(data.data.kind, "dark");
    assert.deepEqual(data.data.vars, {
      "--vscode-foreground": "#cccccc",
      "--vscode-editor-background": "#1f1f1f",
    });
  });

  it("asks for the full set of colours the page needs", () => {
    const p = page();
    const names = [
      "--vscode-font-family",
      "--vscode-font-size",
      "--vscode-editor-font-family",
      "--vscode-foreground",
      "--vscode-descriptionForeground",
      "--vscode-editor-background",
      "--vscode-sideBar-background",
      "--vscode-panel-border",
      "--vscode-widget-border",
      "--vscode-focusBorder",
      "--vscode-textLink-foreground",
      "--vscode-textCodeBlock-background",
      "--vscode-button-background",
      "--vscode-button-foreground",
      "--vscode-button-hoverBackground",
      "--vscode-button-secondaryBackground",
      "--vscode-button-secondaryForeground",
      "--vscode-list-hoverBackground",
      "--vscode-list-activeSelectionBackground",
      "--vscode-testing-iconPassed",
      "--vscode-testing-iconFailed",
      "--vscode-diffEditor-insertedTextBackground",
      "--vscode-diffEditor-removedTextBackground",
      "--vscode-contrastBorder",
    ];
    for (const name of names) p.cssVars[name] = "x";
    p.cssVars["--vscode-not-asked"] = "x";
    ready(p);
    const vars = JSON.parse(JSON.stringify(themes(p)[0]!.message)).data.vars;
    assert.deepEqual(Object.keys(vars).sort(), [...names].sort());
  });

  it("names the kind of theme from the webview's body class", () => {
    const kinds: [string, string][] = [
      ["vscode-dark", "dark"],
      ["vscode-light", "light"],
      ["vscode-high-contrast", "hc"],
      ["vscode-high-contrast vscode-high-contrast-light", "hc-light"],
    ];
    for (const [cls, kind] of kinds) {
      const p = page();
      p.body.className = cls;
      ready(p);
      assert.equal(
        JSON.parse(JSON.stringify(themes(p)[0]!.message)).data.kind,
        kind,
      );
    }
  });

  it("sends the colours again when the theme changes, and only after ready", () => {
    const p = page();
    p.themeChanged();
    assert.equal(themes(p).length, 0);
    ready(p);
    p.body.className = "vscode-light";
    p.themeChanged();
    assert.equal(themes(p).length, 2);
    assert.equal(
      JSON.parse(JSON.stringify(themes(p)[1]!.message)).data.kind,
      "light",
    );
    for (const sent of p.toPage) assert.equal(sent.targetOrigin, SITE);
  });

  it("watches the style of the document and the class of the body", () => {
    const p = page();
    assert.deepEqual(p.observed(), [p.documentElement, p.body]);
  });

  it("covers the page with a placeholder until it is ready", () => {
    const p = page();
    assert.equal(p.stage.className, "loading");
    ready(p);
    assert.equal(p.stage.className, "");
    assert.equal(p.stage.attrs["aria-busy"], "false");
    p.loadFrame();
    assert.equal(p.stage.className, "loading");
    assert.equal(p.stage.attrs["aria-busy"], "true");
  });

  it("stops covering a page that never answers, after 20 seconds", () => {
    const p = page();
    for (let i = 0; i < 40; i++) p.tick();
    assert.equal(p.stage.className, "loading");
    for (let i = 0; i < 20; i++) p.tick();
    assert.equal(p.stage.className, "");
  });

  it("passes on a click on a part tab, with its number", () => {
    const p = page();
    const tab = {
      closest: (s: string) => (s === "[data-part]" ? tab : null),
      getAttribute: (name: string) => (name === "data-part" ? "2" : null),
    };
    p.click(tab);
    assert.deepEqual(JSON.parse(JSON.stringify(p.toHost)), [
      { kind: "openPart", index: 2 },
    ]);
  });

  it("passes on nothing for the tab already shown, so its page keeps its results", () => {
    const p = page();
    const tab = {
      closest: (s: string) => (s === "[data-part]" ? tab : null),
      getAttribute: (name: string) =>
        name === "data-part" ? "2" : name === "aria-current" ? "true" : null,
    };
    p.click(tab);
    assert.deepEqual(p.toHost, []);
  });

  it("passes on nothing for a part number that is not a whole number", () => {
    const p = page();
    for (const n of ["x", "-1", "1.5", ""]) {
      const tab = {
        closest: (s: string) => (s === "[data-part]" ? tab : null),
        getAttribute: (name: string) => (name === "data-part" ? n : null),
      };
      p.click(tab);
    }
    assert.deepEqual(p.toHost, []);
  });

  it("passes on a click on the footer link and keeps the webview from following it", () => {
    const p = page();
    const link = {
      closest: (s: string) => (s === "[data-site]" ? link : null),
    };
    const event = p.click(link);
    assert.equal(event.prevented, true);
    assert.deepEqual(JSON.parse(JSON.stringify(p.toHost)), [
      { kind: "openSite" },
    ]);
  });

  it("ignores any other click", () => {
    const p = page();
    p.click({ closest: () => null });
    p.click(null);
    assert.deepEqual(p.toHost, []);
  });

  it("redraws the frame from the extension's message, and from nothing else", () => {
    const p = page();
    p.send({
      source: null,
      origin: WEBVIEW,
      data: { kind: "chrome", html: "<p>new</p>" },
    });
    assert.equal(p.chrome.innerHTML, "<p>new</p>");
    p.send({
      source: null,
      origin: "https://evil.example",
      data: { kind: "chrome", html: "<p>bad</p>" },
    });
    p.send({
      source: p.contentWindow,
      origin: SITE,
      data: { kind: "chrome", html: "<p>bad</p>" },
    });
    p.send({
      source: null,
      origin: WEBVIEW,
      data: { kind: "chrome", html: 5 },
    });
    assert.equal(p.chrome.innerHTML, "<p>new</p>");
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
