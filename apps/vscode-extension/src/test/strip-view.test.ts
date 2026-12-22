import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";

import type { StripDeps } from "../strip-view.ts";

// strip-view imports VS Code itself: stand in the little of it that the Lab panel uses.
let provider: { resolveWebviewView(v: unknown): unknown };
let picking: { placeHolder?: string } | undefined;
const file = resolve("lab", "index.js");
let gone = true;
(globalThis as { fakeVscode?: unknown }).fakeVscode = {
  Disposable: { from: () => ({ dispose() {} }) },
  Range: class {},
  Uri: { file: (fsPath: string) => ({ scheme: "file", fsPath }) },
  workspace: { registerTextDocumentContentProvider: () => ({}) },
  window: {
    activeTextEditor: { document: { uri: { scheme: "file", fsPath: file } } },
    tabGroups: { all: [] },
    onDidChangeActiveTextEditor: () => ({}),
    registerWebviewViewProvider: (name: string, p: typeof provider) => {
      if (!name.endsWith("quizStrip")) provider = p;
      return {};
    },
    showQuickPick: async (_items: unknown, options: typeof picking) =>
      void (picking = options),
    showTextDocument: async () => {
      if (gone) throw new Error("cannot open file");
    },
  },
};
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === "vscode"
      ? { url: "fake:vscode", shortCircuit: true }
      : next(specifier, context),
  load: (url, context, next) =>
    url === "fake:vscode"
      ? {
          format: "commonjs",
          source: "module.exports = globalThis.fakeVscode",
          shortCircuit: true,
        }
      : next(url, context),
});

/** The Lab panel on screen for one lab. */
async function panel(attempts: object[] = []) {
  const { createStripView } = await import("../strip-view.ts");
  const logged: string[] = [];
  let state: (e: unknown) => void = () => {};
  let press: (m: unknown) => void = () => {};
  const webview = {
    html: "",
    cspSource: "x:",
    options: {},
    onDidReceiveMessage: (f: typeof press) => (press = f),
  };
  const strip = createStripView({
    nonce: () => "n",
    labForFile: async () => ({
      folder: resolve("lab"),
      state: {
        site: "https://a.example.com",
        courseId: "c",
        lessonId: "l",
        assignmentId: "a",
        kind: "function",
        entry: "index.js",
        files: {},
      },
    }),
    suites: {
      read: async () => ({
        title: "Sum",
        statement: "Add them.",
        tests: { format: "cases", cases: [] },
        settings: { showHiddenInputs: false },
        hints: [],
      }),
      readState: async () => undefined,
    },
    attempts: { who: async () => "asha", list: async () => attempts },
    docs: { scheme: "attempt", text: () => "" },
    answerDocs: { scheme: "answer", text: () => "", mark: () => 0 },
    onCheckState: (l: typeof state) => {
      state = l;
      return { dispose() {} };
    },
    online: () => true,
    api: { account: async () => "asha" },
    server: { onChange: () => () => {}, stopOn: () => {} },
    tips: {
      for: () => undefined,
      done: async () => {},
      labOpened: async () => 1,
    },
    log: (line: string) => void logged.push(line),
  } as unknown as StripDeps);
  strip.register();
  await provider.resolveWebviewView({ webview, onDidDispose() {} });
  return {
    strip,
    webview,
    logged,
    press: (m: unknown) => press(m),
    finish: (s: object) =>
      state({ labKey: "https://a.example.com|a", state: s }),
  };
}

const settle = () => new Promise((r) => setTimeout(r, 30));

describe("the attempts button", () => {
  it("with no attempts, says how to make one", async () => {
    const t = await panel();
    await t.strip.pickAttempt();
    assert.equal(picking?.placeHolder, "No attempts yet. Press Run & check.");
  });

  it("with attempts, has no such words", async () => {
    const t = await panel([
      {
        n: 1,
        at: "2026-01-01T00:00:00Z",
        passed: 0,
        total: 1,
        status: "local",
      },
    ]);
    await t.strip.pickAttempt();
    assert.equal(picking?.placeHolder, undefined);
  });
});

describe("a jump to a line in a file that is gone", () => {
  it("says so in the panel and logs why", async () => {
    const t = await panel();
    t.finish({
      phase: "finished",
      attempt: { n: 1, passed: 0, total: 1, status: "local" },
      report: {
        durationMs: 1,
        results: [
          {
            id: "t",
            name: "adds",
            hidden: false,
            passed: false,
            ms: 1,
            expected: "5",
            actual: "0",
          },
        ],
      },
      status: "local",
      folder: resolve("lab"),
      entry: "index.js",
      files: ["index.js"],
      entryLine: 2,
      showHiddenInputs: false,
    });
    await settle();
    assert.match(t.webview.html, /data-type="jump" data-n="0"/);
    t.press({ type: "jump", n: 0 });
    await settle();
    assert.match(t.webview.html, /That file is not there any more\./);
    assert.ok(
      t.logged.some((l) => l.includes(join("lab", "index.js"))),
      t.logged.join(),
    );
    // The file is back: the words go with the jump that opens it.
    gone = false;
    t.press({ type: "jump", n: 0 });
    await settle();
    assert.doesNotMatch(t.webview.html, /That file is not there any more\./);
  });
});
