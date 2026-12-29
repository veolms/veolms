import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";

import { ApiError } from "../api.ts";
import { id } from "../flavour.ts";
import { TRY_CHILD } from "./try-child-source.ts";

import type { StripDeps } from "../strip-view.ts";

// strip-view imports VS Code itself: stand in the little of it that the Lab panel uses.
let provider: { resolveWebviewView(v: unknown): unknown };
let picking: { placeHolder?: string } | undefined;
let pick: (items: unknown[]) => unknown = () => undefined;
const file = resolve("lab", "index.js");
let gone = true;
let quizProvider: typeof provider;
let resized: string[] = [];
let ran: unknown[][] = [];
let told: string[] = [];
/** A tab with two files beside each other. */
class Diff {
  original: { scheme: string; fsPath: string };
  modified: { scheme: string; fsPath: string };
  constructor(original: Diff["original"], modified: Diff["modified"]) {
    this.original = original;
    this.modified = modified;
  }
}
type Tab = { input: unknown; label?: string; group?: unknown };
const group = {
  viewColumn: 2,
  tabs: [] as Tab[],
  activeTab: undefined as Tab | undefined,
};
let tabsChanged: () => void = () => {};
const closed: Tab[] = [];
const settings: Record<string, unknown> = {};
const show = (tab: Tab | undefined, ...others: Tab[]) => {
  group.activeTab = tab;
  group.tabs = [...others, ...(tab ? [tab] : [])];
  tabsChanged();
};
(globalThis as { fakeVscode?: unknown }).fakeVscode = {
  commands: {
    executeCommand: async (c: string, ...args: unknown[]) => {
      resized.push(c);
      ran.push([c, ...args]);
    },
  },
  Disposable: { from: () => ({ dispose() {} }) },
  Range: class {},
  Uri: {
    file: (fsPath: string) => ({ scheme: "file", fsPath }),
    joinPath: (base: { fsPath: string }, name: string) => ({
      fsPath: `${base.fsPath}/${name}`,
    }),
  },
  ConfigurationTarget: { Global: 1 },
  TabInputTextDiff: Diff,
  workspace: {
    registerTextDocumentContentProvider: () => ({}),
    onDidChangeConfiguration: () => ({}),
    getConfiguration: () => ({
      get: (name: string, fallback?: unknown) => settings[name] ?? fallback,
      update: async (name: string, value: unknown) =>
        void (settings[name] = value),
    }),
  },
  window: {
    activeTextEditor: { document: { uri: { scheme: "file", fsPath: file } } },
    tabGroups: {
      all: [group],
      activeTabGroup: group,
      onDidChangeTabs: (f: typeof tabsChanged) => ((tabsChanged = f), {}),
      onDidChangeTabGroups: () => ({}),
      close: async (tabs: Tab[]) => {
        closed.push(...tabs);
        show(undefined, ...group.tabs.filter((t) => !tabs.includes(t)));
      },
    },
    showInformationMessage: async (words: string) => void told.push(words),
    onDidChangeActiveTextEditor: () => ({}),
    registerWebviewViewProvider: (name: string, p: typeof provider) => {
      if (name.endsWith("quizStrip")) quizProvider = p;
      else provider = p;
      return {};
    },
    showQuickPick: async (items: unknown[], options: typeof picking) => (
      (picking = options),
      pick(items)
    ),
    showTextDocument: async (uri: unknown) => {
      shownFiles.push(uri);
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

const SITE = "https://a.example.com";
const shownFiles: unknown[] = [];
/** A lab as a course outline has it. */
const outlineLab = (assignmentId: string, done = false) => ({
  assignmentId,
  title: `Lab ${assignmentId}`,
  kind: "node",
  done,
});
/** A course outline with one lesson. */
const outlineOf = (labs: object[], locked = false) => ({
  course: { id: "c", title: "C", slug: "c" },
  sections: [
    {
      id: "s",
      title: "S",
      lessons: [{ id: "l", title: "L", slug: "l", locked, labs }],
    },
  ],
});
const two = outlineOf([outlineLab("a"), outlineLab("b")]);
/** A lab as the left bar has it. */
const barLab = (assignmentId: string, over: object = {}) => ({
  lessonId: "l",
  assignmentId,
  title: `Lab ${assignmentId}`,
  done: false,
  here: false,
  online: false,
  ...over,
});
const course = (courseId: string, labs: ReturnType<typeof barLab>[]) => ({
  id: courseId,
  title: courseId,
  open: true,
  done: 0,
  total: labs.length,
  lectures: [{ title: "L", labs }],
});

/** The lab view on screen for one lab. */
async function panel(
  attempts: object[] = [],
  kind = "function",
  over: object = {},
) {
  const { createStripView } = await import("../strip-view.ts");
  const logged: string[] = [];
  const posted: {
    type: string;
    lab: string;
    html: string;
    tab?: string;
  }[] = [];
  const pages: string[] = [];
  let state: (e: unknown) => void = () => {};
  let press: (m: unknown) => void = () => {};
  let visibility: () => void = () => {};
  const on = { who: "asha", bar: true };
  const webview = {
    set html(page: string) {
      pages.push(page);
    },
    cspSource: "x:",
    options: {} as { localResourceRoots?: { fsPath: string }[] },
    asWebviewUri: (u: { fsPath: string }) => `x:${u.fsPath}`,
    postMessage: async (m: (typeof posted)[number]) => void posted.push(m),
    onDidReceiveMessage: (f: typeof press) => (press = f),
  };
  const strip = createStripView({
    nonce: () => "n",
    media: { fsPath: "media" },
    site: () => SITE,
    bar: async () => [course("c", [barLab("a"), barLab("b")])],
    barComplete: () => true,
    withOwn: async (_site: string, courses: unknown) => courses,
    cachedOutline: async () => two,
    outline: async () => two,
    barShown: () => on.bar,
    onVisibility: (f: () => void) => {
      visibility = f;
      return { dispose() {} };
    },
    labForFile: async () => ({
      folder: resolve("lab"),
      state: {
        site: SITE,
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
        statement: "Add them.\n\n- one\n- **two**",
        entry: { file: "index.js", name: "add" },
        tests: { format: "cases", cases: [] },
        settings: { showHiddenInputs: false },
        hints: [],
      }),
      readState: async () => undefined,
    },
    attempts: { who: async () => on.who, list: async () => attempts },
    docs: { scheme: "attempt", text: () => "", compare: async () => {} },
    answerDocs: { scheme: "answer", text: () => "", mark: () => 0 },
    onCheckState: (l: typeof state) => {
      state = l;
      return { dispose() {} };
    },
    online: () => true,
    api: { account: async () => on.who },
    server: {
      onChange: () => () => {},
      stopOn: () => {},
      stop: () => {},
      state: () => ({ running: false }),
    },
    tips: {
      for: () => undefined,
      done: async () => {},
    },
    log: (line: string) => void logged.push(line),
    saveFiles: async () => {},
    listed: () => {},
    fetchSuite: async () => false,
    tryChild: TRY_CHILD,
    ...over,
  } as unknown as StripDeps);
  strip.register();
  ran = [];
  const view = { webview, visible: true, onDidDispose() {} };
  await provider.resolveWebviewView(view);
  const finish = (s: object) => state({ labKey: `${SITE}|a`, state: s });
  return {
    strip,
    webview,
    view,
    logged,
    posted,
    pages,
    on,
    press: (m: unknown) => press(m),
    visibility: () => visibility(),
    finish,
    /** What is inside the page now. */
    drawn: () => posted.at(-1)?.html ?? "",
    /** A run by who is signed in now, every check of which passed. */
    async pass() {
      finish({ phase: "running", done: 0, total: 1 });
      await settle();
      finish(run(true));
      await settle();
    },
    opened: () =>
      ran.filter(([c]) => c === id("openLab")).map(([, args]) => args),
  };
}

/** A finished run of one check. */
const run = (passed: boolean) => ({
  phase: "finished",
  attempt: { n: 1, passed: Number(passed), total: 1, status: "local" },
  report: {
    durationMs: 1,
    results: [
      {
        id: "t",
        name: "adds",
        hidden: false,
        passed,
        ms: 1,
        expected: "5",
        actual: passed ? "5" : "0",
      },
    ],
  },
  status: "waiting",
  folder: resolve("lab"),
  entry: "index.js",
  files: ["index.js"],
  entryLine: 2,
  showHiddenInputs: false,
});

const settle = () => new Promise((r) => setTimeout(r, 30));

describe("the attempts button", () => {
  it("with no attempts, says how to make one", async () => {
    const t = await panel();
    await t.strip.pickAttempt();
    assert.equal(picking?.placeHolder, "No tries yet. Press Run.");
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

  it("a picked try is shown on My tries, once", async () => {
    const t = await panel([
      {
        n: 1,
        at: "2026-01-01T00:00:00Z",
        passed: 0,
        total: 1,
        status: "local",
      },
    ]);
    pick = (items) => items[0];
    t.posted.length = 0;
    await t.strip.pickAttempt();
    pick = () => undefined;
    t.strip.redraw();
    await settle();
    assert.deepEqual(
      t.posted.map((m) => m.tab),
      ["tries", undefined],
    );
  });

  it("from a closed panel, brings it up and still lands on My tries", async () => {
    const t = await panel([
      {
        n: 1,
        at: "2026-01-01T00:00:00Z",
        passed: 0,
        total: 1,
        status: "local",
      },
    ]);
    t.view.visible = false;
    pick = (items) => items[0];
    ran = [];
    await t.strip.pickAttempt();
    pick = () => undefined;
    assert.equal(ran[0]?.[0], `${id("strip")}.focus`);
    // What was drawn for a hidden view was lost: the new page asks again.
    t.view.visible = true;
    t.posted.length = 0;
    t.press({ type: "ready" });
    await settle();
    assert.equal(t.posted.at(-1)?.tab, "tries");
  });

  it("with no lab open, says to open one", async () => {
    const t = await panel([], "function", {
      labForFile: async () => undefined,
    });
    told = [];
    await t.strip.pickAttempt();
    assert.deepEqual(told, ["Open a lab first."]);
  });
});

describe("a jump to a line in a file that is gone", () => {
  it("says so in the panel and logs why", async () => {
    gone = true;
    const t = await panel();
    t.finish(run(false));
    await settle();
    assert.match(t.drawn(), /data-type="jump" data-n="0"/);
    t.press({ type: "jump", n: 0 });
    await settle();
    assert.match(t.drawn(), /That file is not there any more\./);
    assert.ok(
      t.logged.some((l) => l.includes(join("lab", "index.js"))),
      t.logged.join(),
    );
    // The file is back: the words go with the jump that opens it.
    gone = false;
    t.press({ type: "jump", n: 0 });
    await settle();
    assert.doesNotMatch(t.drawn(), /That file is not there any more\./);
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
    t.posted.length = 0;
    t.strip.showQuiz({ kind: "message", text: "Opening" } as never, () => {});
    t.strip.redraw();
    await settle();
    assert.match(t.drawn(), /Sum/);
  });
});

describe("the page of the lab view", () => {
  it("is set once, and every change is posted into it", async () => {
    const t = await panel();
    t.finish({ phase: "running", done: 0, total: 1 });
    t.finish(run(false));
    await settle();
    assert.equal(t.pages.length, 1);
    assert.match(t.pages[0]!, /<div id="app"><\/div>/);
    assert.match(t.pages[0]!, /url\("x:media\/manrope-core\.woff2"\)/);
    assert.ok(t.posted.every((m) => m.type === "draw"));
    assert.match(t.drawn(), /0 of 1 check passed/);
    assert.deepEqual(
      t.webview.options.localResourceRoots?.map((u) => u.fsPath),
      ["media"],
    );
  });

  it('draws again when the page says "ready": VS Code made it anew', async () => {
    const t = await panel();
    t.posted.length = 0;
    t.press({ type: "ready" });
    await settle();
    assert.match(t.drawn(), /Sum/);
  });

  it("another lab, or another account, is another page to it", async () => {
    const t = await panel();
    const first = t.posted.at(-1)!.lab;
    t.on.who = "bela";
    t.strip.redraw();
    await settle();
    assert.notEqual(t.posted.at(-1)!.lab, first);
  });

  it("draws the task as it is written", async () => {
    const t = await panel();
    assert.match(t.drawn(), /<li>one<\/li><li><strong>two<\/strong><\/li>/);
  });

  it("the labs button hides the list when it is shown and shows it when not", async () => {
    const t = await panel();
    t.press({ type: "labs" });
    await settle();
    assert.match(t.drawn(), /aria-label="Hide my labs"/);
    t.on.bar = false;
    t.visibility();
    await settle();
    assert.match(t.drawn(), /aria-label="Show my labs"/);
    t.press({ type: "labs" });
    await settle();
    assert.deepEqual(
      ran.map(([c]) => c),
      ["workbench.action.closeSidebar", id("showView")],
    );
  });
});

describe("Previous and Next in the header", () => {
  it("say the lab's place from the outline already known", async () => {
    let reads = 0;
    const t = await panel([], "node", {
      outline: async () => (reads++, two),
    });
    assert.match(t.drawn(), /Lab 1 of 2/);
    assert.equal(reads, 0);
  });

  it("with no outline known yet, draw without it, read it, then draw again", async () => {
    let known: object | undefined;
    let reads = 0;
    const t = await panel([], "node", {
      cachedOutline: async () => known,
      outline: async () => (reads++, (known = two)),
    });
    await settle();
    const places = t.posted.map((m) => /Lab \d of \d/.exec(m.html)?.[0]);
    assert.equal(places[0], undefined);
    assert.equal(places.at(-1), "Lab 1 of 2");
    assert.equal(reads, 1);
  });

  it("an outline that cannot be read is not asked for again and again", async () => {
    let reads = 0;
    const t = await panel([], "node", {
      cachedOutline: async () => undefined,
      outline: async () => {
        reads++;
        throw new Error("offline");
      },
    });
    t.strip.redraw();
    await settle();
    assert.equal(reads, 1);
  });

  const at = { site: SITE, courseId: "c", lessonId: "l", assignmentId: "b" };

  it("open the neighbour through the same command as a click in the list, from the remembered outline", async () => {
    let reads = 0;
    const t = await panel([], "node", {
      outline: async () => (reads++, two),
    });
    const draws = t.posted.length;
    t.press({ type: "next" });
    await settle();
    assert.deepEqual(t.opened(), [at]);
    assert.equal(reads, 0);
    // Drawn again, so the button is free also when the lab did not open.
    assert.ok(t.posted.length > draws);
    // There is nothing before the first lab.
    t.press({ type: "prev" });
    await settle();
    assert.equal(t.opened().length, 1);
  });

  it("never carry a learner to a lab that was locked since", async () => {
    let known = two;
    const t = await panel([], "node", {
      cachedOutline: async () => known,
      outline: async () => known,
    });
    // The course was read again since the page was drawn.
    known = {
      ...two,
      sections: [
        ...outlineOf([outlineLab("a")]).sections,
        ...outlineOf([outlineLab("b")], true).sections,
      ],
    };
    t.press({ type: "next" });
    await settle();
    assert.deepEqual(t.opened(), []);
    // And the header says so now.
    assert.match(t.drawn(), /Lab 1 of 1/);
    assert.match(t.drawn(), /data-type="next" disabled/);
  });

  it("open nothing when another account signed in while it looked", async () => {
    let change = () => {};
    const t = await panel([], "node", {
      cachedOutline: async () => (change(), two),
    });
    change = () => (t.on.who = "bela");
    t.press({ type: "next" });
    await settle();
    assert.deepEqual(t.opened(), []);
  });
});

describe("Next after a pass", () => {
  const done = { done: true };
  const bar = async () => [
    course("c", [barLab("z", done), barLab("a")]),
    course("d", [barLab("w", { online: true }), barLab("x")]),
  ];
  const second = outlineOf([outlineLab("w"), outlineLab("x")]);
  const outline = async (_site: string, courseId: string) =>
    courseId === "d" ? second : two;
  const offered = {
    site: SITE,
    courseId: "d",
    lessonId: "l",
    assignmentId: "x",
  };

  it("after the last lab of a course offers the next course's first lab that runs here", async () => {
    const t = await panel([], "function", { bar, outline });
    await t.pass();
    assert.match(t.drawn(), /Next: Lab x/);
    t.press({ type: "continue" });
    await settle();
    assert.deepEqual(t.opened(), [offered]);
  });

  it("a signed-out pass is offered the next lab too", async () => {
    const t = await panel([], "function", {
      bar,
      outline,
      api: { account: async () => undefined },
      attempts: { who: async () => undefined, list: async () => [] },
    });
    t.finish({ phase: "running", done: 0, total: 1 });
    t.finish({ ...run(true), status: "not-checked" });
    await settle();
    assert.match(t.drawn(), /Next: Lab x/);
  });

  it("another account's pass offers nothing", async () => {
    const t = await panel([], "function", { bar, outline });
    await t.pass();
    t.on.who = "bela";
    t.strip.redraw();
    await settle();
    assert.doesNotMatch(t.drawn(), /data-type="continue"/);
    t.press({ type: "continue" });
    await settle();
    assert.deepEqual(t.opened(), []);
  });

  it("opens nothing when another account signed in while it looked", async () => {
    let change = () => {};
    const t = await panel([], "function", {
      bar,
      outline: async () => (change(), second),
    });
    await t.pass();
    change = () => (t.on.who = "bela");
    t.press({ type: "continue" });
    await settle();
    assert.deepEqual(t.opened(), []);
  });

  it("opens nothing when the lab was locked since", async () => {
    const t = await panel([], "function", {
      bar,
      outline: async () => outlineOf([outlineLab("x")], true),
    });
    await t.pass();
    t.press({ type: "continue" });
    await settle();
    assert.deepEqual(t.opened(), []);
  });

  it("offers to ask about the check the server failed, though it passed here", async () => {
    const t = await panel([], "function", { bar, outline });
    await t.pass();
    assert.doesNotMatch(t.drawn(), /Ask the class/);
    const results = [
      { id: "t", name: "adds", hidden: false, passed: false, ms: 1 },
    ];
    t.finish({
      ...run(true),
      status: "different",
      server: { passed: 0, total: 1, results },
    });
    await settle();
    assert.match(t.drawn(), /Ask the class/);
  });

  it("opens nothing when the server disagreed with the pass while it looked", async () => {
    let disagree = () => {};
    const t = await panel([], "function", {
      bar,
      outline: async () => (disagree(), second),
    });
    await t.pass();
    disagree = () => t.finish({ ...run(true), status: "different" });
    t.press({ type: "continue" });
    await settle();
    assert.deepEqual(t.opened(), []);
  });

  it("shows the result at once, while the list of courses is still on its way", async () => {
    let arrive = (_courses: unknown) => {};
    const list = new Promise((done) => (arrive = done));
    const t = await panel([], "function", { bar: () => list, outline });
    await t.pass();
    assert.match(t.drawn(), /Lab passed/);
    assert.doesNotMatch(t.drawn(), /data-type="continue"|every lab/);
    arrive(await bar());
    await settle();
    assert.match(t.drawn(), /Next: Lab x/);
    // A later redraw keeps the button while the list is read again.
    t.posted.length = 0;
    t.strip.redraw();
    await settle();
    assert.ok(t.posted.every((m) => /Next: Lab x/.test(m.html)));
  });

  it("does not say every lab is passed while a course could not be read", async () => {
    const t = await panel([], "function", {
      bar: async () => [course("c", [barLab("a")])],
      barComplete: () => false,
    });
    await t.pass();
    assert.match(t.drawn(), /Lab passed/);
    assert.doesNotMatch(t.drawn(), /every lab/);
  });

  it("says when nothing is left, for every lab or for those that run here", async () => {
    for (const [last, words] of [
      [barLab("x", done), /You passed every lab<\/p>/],
      [barLab("x", { online: true }), /every lab you can do in VS Code<\/p>/],
    ] as const) {
      const t = await panel([], "function", {
        // The bar may not know yet that the lab on screen is passed.
        bar: async () => [course("c", [barLab("a"), last])],
      });
      await t.pass();
      assert.match(t.drawn(), words);
    }
  });

  it("takes nothing from another site's list", async () => {
    const t = await panel([], "function", {
      site: () => "https://b.example.com",
      bar: async () => [course("d", [barLab("x")])],
    });
    await t.pass();
    assert.match(t.drawn(), /Lab passed/);
    assert.doesNotMatch(t.drawn(), /every lab|data-type="continue"/);
  });

  it("nor when the site changed while the list was read", async () => {
    let site = SITE;
    const t = await panel([], "function", {
      site: () => site,
      bar: async () => (
        (site = "https://b.example.com"),
        [course("d", [barLab("x")])]
      ),
    });
    await t.pass();
    assert.doesNotMatch(t.drawn(), /every lab|data-type="continue"/);
  });

  it("never jumps to another course because this one could not be loaded", async () => {
    const t = await panel([], "function", {
      bar: async () => [course("d", [barLab("x")])],
      barComplete: () => false,
    });
    await t.pass();
    assert.match(t.drawn(), /Lab passed/);
    assert.doesNotMatch(t.drawn(), /data-type="continue"/);
  });

  it("says nothing of the kind when no course could be read", async () => {
    const t = await panel([], "function", { bar: async () => [] });
    await t.pass();
    assert.doesNotMatch(t.drawn(), /every lab|data-type="continue"/);
    assert.match(t.drawn(), /Lab passed/);
  });
});

describe("with no lab open", () => {
  const none = { labForFile: async () => undefined };

  it("Continue offers the lab the learner was on, and opens it", async () => {
    const t = await panel([], "function", {
      ...none,
      bar: async () => [
        course("c", [barLab("a"), barLab("b", { here: true })]),
      ],
    });
    assert.match(t.drawn(), /Ready for a lab\?/);
    assert.match(t.drawn(), /Continue: Lab b/);
    t.press({ type: "continue" });
    await settle();
    assert.deepEqual(t.opened(), [
      { site: SITE, courseId: "c", lessonId: "l", assignmentId: "b" },
    ]);
  });

  it("once that lab is passed, offers the next one", async () => {
    const t = await panel([], "function", {
      ...none,
      bar: async () => [
        course("c", [barLab("a", { here: true, done: true }), barLab("b")]),
      ],
    });
    assert.match(t.drawn(), /Continue: Lab b/);
  });

  it("is drawn at once, and Continue comes when the list has been read", async () => {
    const t = await panel([], "function", {
      ...none,
      bar: async () => (await settle(), [course("c", [barLab("a")])]),
    });
    assert.match(t.posted[0]!.html, /Ready for a lab\?/);
    assert.doesNotMatch(t.posted[0]!.html, /data-type="continue"/);
    assert.match(t.drawn(), /Continue: Lab a/);
    // A later redraw keeps the button while the list is read again.
    t.posted.length = 0;
    t.strip.redraw();
    await new Promise((r) => setTimeout(r, 80));
    assert.ok(t.posted.every((m) => /Continue: Lab a/.test(m.html)));
  });

  it("offers nothing past a course that cannot be loaded, and says so", async () => {
    const t = await panel([], "function", {
      ...none,
      withOwn: async () => undefined,
    });
    assert.match(t.drawn(), /Could not load the course you were on\./);
    assert.doesNotMatch(t.drawn(), /data-type="continue"/);
  });

  it("opens nothing for another account than the one it was offered to", async () => {
    const t = await panel([], "function", none);
    assert.match(t.drawn(), /Continue: Lab a/);
    t.on.who = "bela";
    t.press({ type: "continue" });
    await settle();
    assert.deepEqual(t.opened(), []);
  });
});

describe("the answer beside the code", () => {
  const own = resolve("lab", "helper.js");
  const beside: Tab = {
    input: new Diff(
      { scheme: "file", fsPath: own },
      { scheme: "answer", fsPath: "/x/helper.js" },
    ),
    label: "helper.js (yours ↔ the answer)",
    group,
  };

  it("has a bar while it is on screen, and Back closes it and opens that file", async () => {
    gone = false;
    const saved: string[] = [];
    const t = await panel([], "function", {
      saveFiles: async (folder: string) => void saved.push(folder),
    });
    assert.doesNotMatch(t.drawn(), /data-type="back"/);
    const other: Tab = { input: { uri: { scheme: "file", fsPath: own } } };
    show(beside, other);
    await settle();
    assert.match(t.drawn(), /data-type="back"/);
    shownFiles.length = closed.length = 0;
    t.press({ type: "back" });
    await settle();
    assert.deepEqual(saved, [resolve("lab")]); // or closing would ask about unsaved code
    assert.deepEqual(closed, [beside]);
    assert.deepEqual(shownFiles, [{ scheme: "file", fsPath: own }]);
    assert.doesNotMatch(t.drawn(), /data-type="back"/);
    gone = true;
  });

  it("switches between side by side and one view", async () => {
    settings.useInlineViewWhenSpaceIsLimited = true;
    const t = await panel();
    show(beside);
    await settle();
    t.press({ type: "sides" });
    await settle();
    assert.equal(settings.renderSideBySide, false);
    assert.match(t.drawn(), /Show side by side/);
    ran = [];
    t.press({ type: "sides" });
    await settle();
    // Opened anew, the same two files: VS Code would keep the left side's long lines cut off.
    const { original, modified } = beside.input as Diff;
    assert.deepEqual(
      ran.filter(([c]) => c === "vscode.diff"),
      [["vscode.diff", original, modified, beside.label, { viewColumn: 2 }]],
    );
    show(beside);
    await settle();
    assert.equal(settings.renderSideBySide, true);
    // Else a small window would still show one view.
    assert.equal(settings.useInlineViewWhenSpaceIsLimited, false);
    assert.match(t.drawn(), /Show in one view/);
    show(undefined);
  });
});

describe("My tries", () => {
  const attempt = {
    n: 3,
    at: "2026-01-01T00:00:00Z",
    passed: 0,
    total: 1,
    status: "waiting",
    results: run(false).report.results,
  };

  it("using an old try's code again goes back to the lab's own file", async () => {
    gone = false;
    const restored: number[] = [];
    const t = await panel([attempt], "function", {
      docs: {
        scheme: "attempt",
        text: () => "",
        compare: async () => {},
        restore: async (_lab: unknown, n: number) => void restored.push(n),
      },
    });
    t.press({ type: "compare", n: 3 });
    await settle();
    shownFiles.length = 0;
    t.press({ type: "restore", n: 3 });
    await settle();
    assert.deepEqual(restored, [3]);
    assert.equal(shownFiles.length, 1);
    assert.doesNotMatch(t.drawn(), /data-type="restore"/);
    // A file that is gone is said on the panel.
    gone = true;
    t.press({ type: "compare", n: 3 });
    await settle();
    t.press({ type: "back" });
    await settle();
    assert.match(t.drawn(), /That file is not there any more\./);
  });

  it("compares the try that was pressed, and the results' lines still jump", async () => {
    gone = true;
    const compared: number[] = [];
    const t = await panel([attempt], "function", {
      docs: {
        scheme: "attempt",
        text: () => "",
        compare: async (_lab: unknown, n: number) => void compared.push(n),
      },
    });
    t.finish(run(false));
    await settle();
    t.press({ type: "compare", n: 3 });
    await settle();
    assert.deepEqual(compared, [3]);
    assert.match(t.drawn(), /data-type="restore" data-n="3"/);
    t.press({ type: "jump", n: 0 });
    await settle();
    assert.match(t.drawn(), /That file is not there any more\./);
  });
});

describe("Send", () => {
  /** A Node lab in a real folder, and a server that is down. */
  async function sender(
    entry = "index.js",
    source = "const s = await server();",
    over: Partial<StripDeps> = {},
  ) {
    const folder = await mkdtemp(join(tmpdir(), "send-"));
    await writeFile(join(folder, "index.js"), "", "utf8");
    const order: string[] = [];
    const t = await panel([], "node", {
      labForFile: async () => ({
        folder,
        state: {
          site: SITE,
          courseId: "c",
          lessonId: "l",
          assignmentId: "a",
          kind: "node",
          entry,
          files: {},
        },
      }),
      saveFiles: async (saved: string) => {
        await new Promise((r) => setTimeout(r, 5));
        order.push(`saved ${saved}`);
      },
      server: {
        onChange: () => () => {},
        stopOn: () => {},
        stop: () => void order.push("stopped"),
        state: () => ({ running: false }),
        start: async (a: { entry: string }) =>
          void order.push(`started ${a.entry}`),
      },
      suites: {
        read: async () => ({
          title: "Server",
          statement: "Answer.",
          entry: { file: "index.js" },
          tests: { format: "script", source, tests: [] },
          settings: { showHiddenInputs: false },
          hints: [],
        }),
        readState: async () => undefined,
      } as never,
      ...over,
    });
    const send = async () => {
      t.press({ type: "send", input: { method: "GET", path: "/", body: "" } });
      await settle();
      await rm(folder, { recursive: true, force: true });
    };
    return { t, order, folder, send };
  }

  it("saves the lab's files first, so the newest code runs", async () => {
    const s = await sender();
    await s.send();
    assert.deepEqual(s.order, [`saved ${s.folder}`, "started index.js"]);
  });

  it("in a lab with no server saves, then runs the learner's own code", async () => {
    let asked = 0;
    const s = await sender(
      "index.js",
      `const { twice } = require("./index.js");
test("a", () => { expect(twice(2)).toBe(4); });`,
      {
        nodeFor: async () => {
          asked++;
          return { ok: true, node: process.execPath } as never;
        },
      },
    );
    await writeFile(
      join(s.folder, "index.js"),
      "exports.twice = (n) => n * 2;",
      "utf8",
    );
    assert.match(s.t.drawn(), /twice\(2\)/);
    const input = { method: "GET", path: "/", body: "", text: "twice(21)" };
    s.t.press({ type: "send", input });
    for (let i = 0; i < 200 && !/Your code returned/.test(s.t.drawn()); i++)
      await settle();
    assert.match(s.t.drawn(), /Your code returned[^]*42/);
    assert.equal(asked, 1);
    assert.deepEqual(s.order, [`saved ${s.folder}`]);
    await rm(s.folder, { recursive: true, force: true, maxRetries: 5 });
  });

  it("lists the checks for Testing at start, before the panel is opened, and again for another learner", async () => {
    const lists: { entry: string; checks: unknown[] }[] = [];
    const t = await panel([], "node", {
      listed: (l: (typeof lists)[number]) => void lists.push(l),
    });
    await settle();
    const before = lists.length;
    assert.ok(before > 0);
    t.strip.accountChanged();
    await settle();
    assert.ok(lists.length > before);
  });

  it("a lab whose checks are not here empties the list, then gets them, at the latest after a sign-in", async () => {
    const lists: string[][] = [];
    let here = false;
    let down = true;
    const suite = {
      title: "Sum",
      statement: "Add.",
      entry: { file: "index.js" },
      tests: { format: "script", source: "", tests: [{ id: "a", name: "A" }] },
      settings: { showHiddenInputs: false },
      hints: [],
    };
    const t = await panel([], "node", {
      suites: {
        read: async () => (here ? suite : undefined),
        readState: async () => undefined,
      },
      fetchSuite: async () => (here = !down),
      listed: (l: { checks: { id: string }[] }) =>
        void lists.push(l.checks.map((c) => c.id)),
    });
    await settle();
    assert.ok(lists.length && lists.every((l) => !l.length));
    // The site could not be asked then: signing in asks again.
    down = false;
    t.strip.accountChanged();
    for (let i = 0; i < 50 && !lists.at(-1)?.length; i++) await settle();
    assert.deepEqual(lists.at(-1), ["a"]);
  });

  it("an entry file outside the lab's folder is refused with a note", async () => {
    const s = await sender("../outside.js");
    await s.send();
    assert.deepEqual(s.order, []);
    assert.match(
      s.t.drawn(),
      /This lab&#39;s entry file is outside its folder\./,
    );
  });

  it('"Stop server" stops it', async () => {
    const s = await sender();
    s.t.press({ type: "serverStop" });
    await settle();
    assert.deepEqual(s.order, ["stopped"]);
    await rm(s.folder, { recursive: true, force: true });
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

const suiteOf = {
  title: "Sum",
  statement: "Add them.",
  entry: { file: "index.js", name: "add" },
  tests: { format: "cases", cases: [] },
  settings: { showHiddenInputs: false },
  hints: [],
};

/** Waits until `ok`, a second at most. */
async function until(ok: () => boolean) {
  for (let i = 0; i < 40 && !ok(); i++) await settle();
}

describe("a press on the panel", () => {
  it("is answered by a draw, also when there is nothing to do", async () => {
    const t = await panel([], "function", {
      fetchAnswer: async () => undefined,
      attempts: { who: async () => undefined, list: async () => [] },
      api: { account: async () => undefined },
    });
    for (const press of [
      { type: "answer" },
      { type: "ask" },
      { type: "askSend" },
      { type: "compare", n: 9 },
      { type: "restore", n: 9 },
    ]) {
      const draws = t.posted.length;
      t.press(press);
      await settle();
      assert.ok(t.posted.length > draws, press.type);
    }
  });

  it("is answered by a draw when it fails, and the failure is logged", async () => {
    const t = await panel([], "function", {
      fetchAnswer: async () => {
        throw new Error("boom");
      },
    });
    const draws = t.posted.length;
    t.press({ type: "answer" });
    await settle();
    assert.ok(t.posted.length > draws);
    assert.ok(
      t.logged.some((l) => l.includes("boom")),
      t.logged.join(),
    );
  });

  it("See the answer pressed again while it is under way asks the site once", async () => {
    let asked = 0;
    let arrive = () => {};
    const t = await panel([], "function", {
      fetchAnswer: () => (
        asked++,
        new Promise<undefined>((done) => (arrive = () => done(undefined)))
      ),
    });
    t.press({ type: "answer" });
    await settle();
    // A draw from elsewhere frees the button in the page.
    t.strip.redraw();
    await settle();
    t.press({ type: "answer" });
    await settle();
    assert.equal(asked, 1);
    arrive();
    await settle();
    t.press({ type: "answer" });
    await settle();
    assert.equal(asked, 2);
  });

  it("typing reads neither the tries nor the checks", async () => {
    let reads = 0;
    const t = await panel([], "function", {
      suites: {
        read: async () => (reads++, suiteOf),
        readState: async () => (reads++, undefined),
      },
      attempts: {
        who: async () => "asha",
        list: async () => (reads++, []),
      },
    });
    await settle();
    reads = 0;
    t.press({
      type: "draft",
      input: { method: "GET", path: "/a", body: "" },
    });
    t.press({ type: "askText", text: "why" });
    t.press({ type: "askCode", on: false });
    await settle();
    assert.equal(reads, 0);
  });
});

describe("drawing", () => {
  it("reads one draw at a time, and the newest is what is drawn", async () => {
    let reads = 0;
    let slow = false;
    let title = "Sum";
    const t = await panel([], "function", {
      suites: {
        read: async () => {
          reads++;
          const read = { ...suiteOf, title };
          if (slow) await settle();
          return read;
        },
        readState: async () => undefined,
      },
    });
    await settle();
    reads = 0;
    slow = true;
    t.posted.length = 0;
    for (const next of ["one", "two", "three", "four", "five"]) {
      title = next;
      t.strip.redraw();
    }
    await until(() => /<h1 title="five">/.test(t.drawn()));
    await settle();
    assert.match(t.drawn(), /<h1 title="five">/);
    assert.equal(reads, 2);
    assert.equal(t.posted.length, 1);
  });

  it("a check that finished draws nothing: the page shows no count", async () => {
    const t = await panel();
    t.finish({ phase: "running", done: 0, total: 3 });
    await settle();
    const draws = t.posted.length;
    for (const done of [1, 2, 3])
      t.finish({ phase: "running", done, total: 3 });
    await settle();
    assert.equal(t.posted.length, draws);
  });

  it("a pass the site has not answered offers no next lab until it does", async () => {
    const t = await panel();
    t.finish({ phase: "running", done: 0, total: 1 });
    await settle();
    t.finish({ ...run(true), status: "checking" });
    await settle();
    assert.match(t.drawn(), /1 of 1 check passed/);
    assert.doesNotMatch(t.drawn(), /Lab passed|data-type="continue"/);
    t.finish({
      ...run(true),
      status: "confirmed",
      server: { passed: 1, total: 1, results: run(true).report.results },
    });
    await settle();
    assert.match(t.drawn(), /Next: Lab b[^]*Lab passed/);
  });
});

describe("a lab whose checks are not here yet", () => {
  it("has its name from the course, says it is loading, then why it could not", async () => {
    let arrive = () => {};
    const t = await panel([], "node", {
      suites: {
        read: async () => undefined,
        readState: async () => undefined,
      },
      fetchSuite: () =>
        new Promise<boolean>((done) => (arrive = () => done(false))),
    });
    await settle();
    assert.match(t.drawn(), /<h1 title="Lab a">/);
    assert.match(t.drawn(), /Loading the task…/);
    arrive();
    await settle();
    assert.match(
      t.drawn(),
      /Could not load the task\. Check your connection, then open the lab again\./,
    );
    assert.doesNotMatch(t.drawn(), /Loading the task/);
  });
});

describe("Next from the course as remembered", () => {
  it("after a pass opens with no request for the course", async () => {
    let reads = 0;
    const t = await panel([], "function", {
      outline: async () => (reads++, two),
    });
    await t.pass();
    t.press({ type: "continue" });
    await settle();
    assert.equal(t.opened().length, 1);
    assert.equal(reads, 0);
  });

  it("reads the course when none is remembered", async () => {
    let reads = 0;
    const t = await panel([], "function", {
      cachedOutline: async () => undefined,
      outline: async () => (reads++, two),
    });
    await t.pass();
    const before = reads;
    t.press({ type: "continue" });
    await settle();
    assert.equal(t.opened().length, 1);
    assert.equal(reads, before + 1);
  });
});

describe("a try", () => {
  it("saves the files and finds Node.js at the same time", async () => {
    const order: string[] = [];
    let saved = () => {};
    const t = await panel([], "function", {
      suites: {
        read: async () => ({
          ...suiteOf,
          tests: {
            format: "script",
            source: `const { twice } = require("./index.js");
test("a", () => { expect(twice(2)).toBe(4); });`,
            tests: [],
          },
        }),
        readState: async () => undefined,
      } as never,
      saveFiles: () => new Promise<void>((done) => (saved = () => done())),
      nodeFor: async () => {
        order.push("node");
        return { ok: false, message: "No Node.js." } as never;
      },
    });
    t.press({
      type: "send",
      input: { method: "GET", path: "/", body: "", text: "twice(1)" },
    });
    await settle();
    assert.deepEqual(order, ["node"]);
    saved();
    await settle();
    assert.match(t.drawn(), /No Node\.js\./);
  });
});

describe("clues from the class", () => {
  const labPosts = { comments: true, questions: true };
  const thread = (id: string, content: string, isOwn = false) => ({
    id,
    author: { displayName: "Meera", username: null, role: "Student" },
    kind: "comment",
    content,
    likesCount: 0,
    repliesCount: 0,
    isOwn,
    createdAt: new Date().toISOString(),
  });
  /** A lab on a site that keeps clues, its calls noted. */
  const withClues = async (outline: object = { ...two, labPosts }) => {
    const calls: unknown[][] = [];
    const hooks = { calls, answer: (): unknown => thread("t2", "Mine", true) };
    const t = await panel([], "function", {
      cachedOutline: async () => outline,
      labFileContents: async () => [{ path: "index.js", content: "code()" }],
      api: {
        account: async () => "asha",
        get: async (...a: unknown[]) => {
          calls.push(["get", a[1]]);
          return {
            threads: [thread("t1", "Print it first.")],
            nextCursor: null,
          };
        },
        post: async (...a: unknown[]) => {
          calls.push(["post", a[1], a[3]]);
          return hooks.answer();
        },
      },
    });
    await settle();
    return Object.assign(hooks, { press: t.press, drawn: t.drawn });
  };

  it("nothing is asked of the site until Help shows them, then once", async () => {
    const t = await withClues();
    assert.match(t.drawn(), /data-wait="clues"/);
    assert.deepEqual(t.calls, []);
    t.press({ type: "load", id: "clues" });
    t.press({ type: "load", id: "clues" });
    await settle();
    assert.equal(t.calls.length, 1);
    assert.match(
      String(t.calls[0]![1]),
      /^\/courses\/c\/lessons\/l\/threads\?assignmentId=/,
    );
    assert.match(t.drawn(), /Print it first\./);
  });

  it("a site without clues, or a course that allows none, is not asked", async () => {
    for (const outline of [
      two,
      { ...two, labPosts: { comments: false, questions: false } },
    ]) {
      const t = await withClues(outline);
      assert.doesNotMatch(t.drawn(), /Clues from your class/);
    }
    const old = await withClues(two);
    old.press({ type: "load", id: "clues" });
    old.press({ type: "clue" });
    await settle();
    assert.deepEqual(old.calls, []);
    assert.doesNotMatch(old.drawn(), /id="askText"/);
  });

  it("a clue is written on its own page and is on top once shared", async () => {
    const t = await withClues();
    t.press({ type: "load", id: "clues" });
    await settle();
    t.press({ type: "clue" });
    await settle();
    assert.match(t.drawn(), /Share a clue<\/h2>/);
    t.press({ type: "askText", text: "Mine" });
    t.press({ type: "askSend" });
    await settle();
    const [, path, body] = t.calls.at(-1)! as [string, string, object];
    assert.equal(path, "/courses/c/lessons/l/threads");
    assert.partialDeepStrictEqual(body, {
      lessonId: "l",
      kind: "comment",
      content: "Mine",
    });
    assert.ok("assignmentId" in body);
    assert.doesNotMatch(t.drawn(), /id="askText"/);
    assert.ok(t.drawn().indexOf("Mine") < t.drawn().indexOf("Print it first."));
  });

  it("a question needs no failing check", async () => {
    const t = await withClues();
    t.press({ type: "ask" });
    await settle();
    assert.match(t.drawn(), /Ask a question<\/h2>/);
  });

  it("a clue that could not be sent waits behind the question being written", async () => {
    let refuse = (_: Error) => {};
    const t = await withClues();
    t.press({ type: "clue" });
    await settle();
    t.press({ type: "askText", text: "My clue" });
    t.answer = () => new Promise((_, no) => (refuse = no));
    t.press({ type: "askSend" });
    await settle();
    t.press({ type: "askClose" });
    await settle();
    t.press({ type: "ask" });
    await settle();
    refuse(new ApiError(500, "x", "X"));
    await settle();
    assert.match(t.drawn(), /Ask a question<\/h2>/);
    t.press({ type: "askClose" });
    await settle();
    assert.match(t.drawn(), /Share a clue<\/h2>.*My clue/s);
  });
});
