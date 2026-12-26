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
let quizProvider: typeof provider;
let resized: string[] = [];
(globalThis as { fakeVscode?: unknown }).fakeVscode = {
  commands: { executeCommand: async (c: string) => void resized.push(c) },
  Disposable: { from: () => ({ dispose() {} }) },
  Range: class {},
  Uri: { file: (fsPath: string) => ({ scheme: "file", fsPath }) },
  workspace: { registerTextDocumentContentProvider: () => ({}) },
  window: {
    activeTextEditor: { document: { uri: { scheme: "file", fsPath: file } } },
    tabGroups: { all: [] },
    onDidChangeActiveTextEditor: () => ({}),
    registerWebviewViewProvider: (name: string, p: typeof provider) => {
      if (name.endsWith("quizStrip")) quizProvider = p;
      else provider = p;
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
async function panel(
  attempts: object[] = [],
  kind = "function",
  over: object = {},
) {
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
        kind,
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
    ...over,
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

describe("Start my server", () => {
  it("saves the lab's files first, so the newest code runs", async () => {
    const order: string[] = [];
    const t = await panel([], "node", {
      saveFiles: async (folder: string) => {
        await new Promise((r) => setTimeout(r, 5));
        order.push(`saved ${folder}`);
      },
      server: {
        onChange: () => () => {},
        stopOn: () => {},
        state: () => ({ phase: "off" }),
        start: (a: { entry: string }) => void order.push(`started ${a.entry}`),
      },
    });
    t.press({ type: "serverStart" });
    await settle();
    assert.deepEqual(order, [`saved ${resolve("lab")}`, "started index.js"]);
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

describe("the Lab panel on the right", () => {
  it("gives the size its page sent, and waits for one that is not there yet", async () => {
    const t = await panel();
    const first = t.strip.size();
    t.press({ type: "size", width: "wide", windowWidth: 1452 });
    t.press({ type: "size", width: 290, windowWidth: 1452 });
    assert.deepEqual(await first, { width: 290, windowWidth: 1452 });
    t.press({ type: "size", width: 650, windowWidth: 1452 });
    await settle();
    assert.deepEqual(await t.strip.size(), { width: 650, windowWidth: 1452 });
  });

  it("is still drawn while a quiz is open: it has its own place", async () => {
    const t = await panel();
    t.webview.html = "";
    t.strip.showQuiz({ kind: "message", text: "Opening" } as never, () => {});
    t.strip.redraw();
    await settle();
    assert.match(t.webview.html, /Sum/);
  });
});

describe("the panel's height for a quiz", () => {
  const taller = "workbench.action.decreaseViewHeight";
  const shorter = "workbench.action.increaseViewHeight";
  const opening = { kind: "message", text: "Opening…", title: "Quiz" } as never;
  const question = {
    kind: "question",
    title: "Quiz",
    history: [],
    session: {
      index: 0,
      answers: {},
      questions: [
        { id: "q", questionType: "single_choice", prompt: "Q", options: [] },
      ],
    },
  } as never;
  /** What the page posts once it is laid out. */
  async function quizPanel() {
    const t = await panel();
    let fit: (m: unknown) => void = () => {};
    await quizProvider.resolveWebviewView({
      visible: true,
      webview: {
        html: "",
        cspSource: "x:",
        onDidReceiveMessage: (f: typeof fit) => (fit = f),
      },
      onDidDispose() {},
    });
    resized = [];
    const open = () => {
      t.strip.showQuiz(opening, () => {});
      t.strip.showQuiz(question, () => {});
    };
    open();
    return {
      open,
      strip: t.strip,
      read: async (height: number, need: number) => {
        fit({ type: "fit", height, need });
        await settle();
      },
    };
  }

  it("grows once for a quiz, again for the next one, and gives it all back at the end", async () => {
    const t = await quizPanel();
    await t.read(200, 300);
    await t.read(320, 400);
    assert.deepEqual(resized, [taller, taller]);
    t.open();
    await t.read(320, 370);
    await t.read(380, 370);
    assert.equal(resized.length, 3);
    t.strip.endQuiz();
    await settle();
    assert.deepEqual(resized.slice(3), [shorter, shorter, shorter]);
  });

  it("leaves a height the learner chose on the result page", async () => {
    const t = await quizPanel();
    await t.read(200, 300);
    t.strip.showQuiz(opening, () => {}); // any page that is not a question
    await t.read(500, 300);
    t.strip.endQuiz();
    await settle();
    assert.deepEqual(resized, [taller, taller]);
  });

  it("leaves a height the learner chose since", async () => {
    const t = await quizPanel();
    await t.read(200, 300);
    await t.read(500, 300);
    t.strip.endQuiz();
    await settle();
    assert.deepEqual(resized, [taller, taller]);
  });
});
