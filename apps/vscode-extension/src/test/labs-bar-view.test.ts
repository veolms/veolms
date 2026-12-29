import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { runInNewContext } from "node:vm";

import type { EditorOutline } from "@veolms/contracts";

import type { BarModel } from "../labs-list.ts";

// The view imports VS Code itself: stand in the little of it that it uses.
let ran: unknown[][] = [];
let provider: { resolveWebviewView(v: unknown): void };
(globalThis as { fakeBarVscode?: unknown }).fakeBarVscode = {
  commands: { executeCommand: async (...a: unknown[]) => void ran.push(a) },
  env: { openExternal: async (u: unknown) => void ran.push(["external", u]) },
  Uri: {
    parse: (s: string) => s,
    joinPath: (base: string, ...parts: string[]) => [base, ...parts].join("/"),
  },
  Disposable: class {
    dispose: () => void;
    constructor(dispose: () => void) {
      this.dispose = dispose;
    }
  },
  window: {
    registerWebviewViewProvider: (_name: string, p: typeof provider) => {
      provider = p;
      return { dispose() {} };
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
          source: "module.exports = globalThis.fakeBarVscode",
          shortCircuit: true,
        }
      : next(url, context),
});

const fake = (globalThis as unknown as { fakeBarVscode: { commands: unknown } })
  .fakeBarVscode;
const realCommands = fake.commands;

const load = async () => ({
  ...(await import("../labs-bar-view.ts")),
  ...(await import("../labs-list.ts")),
});
const settle = () => new Promise((done) => setImmediate(done));

function fakeView() {
  let press: (m: unknown) => void = () => {};
  let dispose = () => {};
  let seen = () => {};
  const drawn: string[] = [];
  // What webview.html holds, and what a later message put in the list.
  let source = "";
  let inner: string | undefined;
  const view = {
    visible: true,
    description: undefined as string | undefined,
    webview: {
      cspSource: "x:",
      options: {} as { localResourceRoots?: unknown[] },
      set html(text: string) {
        source = text;
        inner = undefined;
        drawn.push(text);
      },
      get html() {
        return inner === undefined
          ? source
          : source.replace(
              /(<div class="list">)[\s\S]*(<\/div>\n<script)/,
              (_, open: string, close: string) => open + inner + close,
            );
      },
      postMessage: async (m: { type: string; html: string }) => {
        if (m.type === "draw") drawn.push((inner = m.html));
        return true;
      },
      asWebviewUri: (u: string) => `x:${u}`,
      onDidReceiveMessage: (f: typeof press) => (press = f),
    },
    onDidChangeVisibility: (f: () => void) => (seen = f),
    onDidDispose: (f: () => void) => (dispose = f),
  };
  return {
    view,
    drawn,
    source: () => source,
    press: async (m: unknown) => {
      press(m);
      await settle();
    },
    hide: () => {
      view.visible = false;
      seen();
    },
    show: () => {
      view.visible = true;
      inner = undefined; // VS Code makes the page again from webview.html
      seen();
    },
    dispose: () => dispose(),
  };
}

async function bar() {
  const { createLabsBar } = await load();
  ran = [];
  const made = createLabsBar({
    extensionUri: "ext" as never,
    nonce: () => "n",
  });
  made.register();
  return made;
}

const courses = (title = "Echo server", here = false): BarModel => ({
  kind: "courses",
  failed: [],
  courses: [
    {
      id: "node",
      title: "Node.js",
      open: true,
      done: 0,
      total: 2,
      lectures: [
        {
          title: "HTTP",
          labs: [
            {
              lessonId: "l1",
              assignmentId: "a1",
              title,
              done: false,
              here,
              online: false,
            },
            {
              lessonId: "l2",
              assignmentId: "a2",
              title: "A web page",
              done: false,
              here: false,
              online: true,
            },
          ],
        },
      ],
    },
  ],
});

/** The real list over a fake course: two lessons with one lab each. */
async function listed() {
  const { createLabsList } = await load();
  const site = "https://a.example.com";
  const labOf = (assignmentId: string) => ({
    assignmentId,
    title: `Lab ${assignmentId}`,
    kind: "function",
    done: false,
  });
  const outline = {
    sections: [
      {
        lessons: ["a1", "a2"].map((a) => ({
          id: `l-${a}`,
          title: `Lesson ${a}`,
          locked: false,
          labs: [labOf(a)],
        })),
      },
    ],
  } as unknown as EditorOutline;
  const kept = new Map<string, boolean>();
  const at = { lab: "a1" };
  const opened = {
    get: (id: string) => kept.get(id),
    set: async (id: string, open: boolean) => void kept.set(id, open),
  };
  const list = createLabsList({
    model: {
      courses: async () => [{ id: "node", title: "Node.js", slug: "node" }],
      outline: async () => outline,
    } as never,
    site: () => site,
    who: async () => "a",
    last: async () => ({ courseId: "node", assignmentId: at.lab }),
    opened,
  });
  return { list, opened, kept, at, site };
}

/** Runs the page's script against a fake page. `kept` is what VS Code remembered from the page before. */
function page(
  html: string,
  kept: Record<string, unknown> = {},
  hasKeyboard = true,
) {
  const script = /<script nonce="[^"]*">([\s\S]*)<\/script>/.exec(html)![1]!;
  const posted: unknown[] = [];
  const on: Record<string, (e?: unknown) => void> = {};
  const button = (m: RegExpMatchArray) => ({
    dataset: { type: m[1]!, id: m[2] } as { type: string; id?: string },
    current: m[3]!.includes("aria-current"),
    busy: m[3]!.includes("aria-busy"),
    focused: 0,
    scrolled: 0,
    focus() {
      this.focused++;
    },
    scrollIntoView() {
      this.scrolled++;
    },
    closest() {
      return this;
    },
    setAttribute(name: string) {
      this[name === "aria-busy" ? "busy" : "current"] = true;
    },
    hasAttribute(name: string) {
      return name === "aria-busy" ? this.busy : this.current;
    },
    removeAttribute(name: string) {
      this[name === "aria-busy" ? "busy" : "current"] = false;
    },
  });
  const rows = (text: string) =>
    [
      ...text.matchAll(
        /<button type="button"[^>]*?data-type="(\w+)"(?: data-id="([^"]*)")?([^>]*)>([\s\S]*?)<\/button>/g,
      ),
    ].map(button);
  let buttons = rows(html);
  const list = {
    scrollTop: 0,
    set innerHTML(text: string) {
      buttons = rows(text);
    },
    addEventListener: (name: string, fn: () => void) =>
      (on[`list:${name}`] = fn),
  };
  runInNewContext(script, {
    acquireVsCodeApi: () => ({
      getState: () => kept,
      setState: (s: object) => (kept = { ...s }),
      postMessage: (m: unknown) => posted.push(m),
    }),
    addEventListener: (name: string, fn: () => void) => (on[name] = fn),
    document: {
      hasFocus: () => hasKeyboard,
      querySelector: (q: string) =>
        q === ".list" ? list : (buttons.find((b) => b.current) ?? null),
      querySelectorAll: () => buttons,
      body: { classList: { toggle: () => {} } },
      addEventListener: (name: string, fn: () => void) => (on[name] = fn),
    },
  });
  const of = (id: string) => buttons.find((b) => b.dataset.id === id)!;
  return { list, of, on, posted, kept: () => kept };
}

describe("a press in the labs list", () => {
  it("opens a lab on this computer, or its page when it runs on the website", async () => {
    const { barActions } = await load();
    const made = await bar();
    const v = fakeView();
    provider.resolveWebviewView(v.view);
    const toggled: string[] = [];
    let cleared = 0;
    made.use({
      read: async () => courses(),
      message: barActions({
        site: () => "https://a.example.com",
        toggle: async (id) => void toggled.push(id),
        redraw: () => {},
        clear: () => cleared++,
      }),
    });
    await settle();
    assert.deepEqual(v.view.webview.options.localResourceRoots, ["ext/media"]);
    assert.ok(v.view.webview.html.includes("x:ext/media/manrope-core.woff2"));
    const args = {
      site: "https://a.example.com",
      courseId: "node",
      lessonId: "l1",
      assignmentId: "a1",
    };
    ran = [];
    await v.press({ type: "lab", id: "a1" });
    await v.press({ type: "lab", id: "a2" });
    await v.press({ type: "lab", id: "made-up" });
    await v.press({ type: "course", id: "node" });
    for (const type of ["signIn", "getStarted", "addSite", "trust", "retry"])
      await v.press({ type });
    await v.press({ type: "website" });
    assert.deepEqual(ran, [
      ["veolms.openLab", args],
      [
        "veolms.open",
        { ...args, lessonId: "l2", assignmentId: "a2", kind: "online-lab" },
      ],
      ["veolms.signIn"],
      ["veolms.getStarted"],
      ["veolms.addSite"],
      ["workbench.trust.manage"],
      ["veolms.refresh"],
      ["external", "https://a.example.com"],
    ]);
    assert.deepEqual(toggled, ["node"]);
    // "Try again" shows that it is trying, even when the answer comes out the same.
    assert.equal(cleared, 1);
  });
});

describe("the labs list on screen", () => {
  it("never draws a slower read over a newer one", async () => {
    const made = await bar();
    const v = fakeView();
    provider.resolveWebviewView(v.view);
    const replies: ((m: BarModel) => void)[] = [];
    made.use({
      read: () => new Promise((done) => replies.push(done)),
      message: () => {},
    });
    made.redraw();
    replies.at(-1)!(courses("Newer"));
    await settle();
    replies[0]!(courses("Older"));
    await settle();
    assert.match(v.view.webview.html, /Newer/);
    assert.ok(!v.drawn.some((html) => html.includes("Older")));
  });

  it("drops the last account's list at once, and when a read was for no account any more", async () => {
    const made = await bar();
    const v = fakeView();
    provider.resolveWebviewView(v.view);
    let answer: BarModel | undefined = courses("Asha's");
    made.use({ read: async () => answer, message: () => {} });
    await settle();
    made.clear();
    assert.match(v.view.webview.html, /Loading your labs…/);
    made.redraw();
    await settle();
    assert.match(v.view.webview.html, /Asha/);
    answer = undefined;
    made.redraw();
    await settle();
    assert.match(v.view.webview.html, /Loading your labs…/);
  });

  it("is not drawn again when nothing changed, and a failed read says so", async () => {
    const made = await bar();
    const v = fakeView();
    provider.resolveWebviewView(v.view);
    let fail = false;
    made.use({
      read: async () => {
        if (fail) throw new Error("boom");
        return courses();
      },
      message: () => {},
    });
    await settle();
    const draws = v.drawn.length;
    made.redraw();
    await settle();
    assert.equal(v.drawn.length, draws);
    fail = true;
    made.redraw();
    await settle();
    assert.match(v.view.webview.html, /Could not load\./);
  });

  it("turns the paused page into the list in the same view, once the folder is trusted", async () => {
    const made = await bar();
    const v = fakeView();
    provider.resolveWebviewView(v.view);
    const paused = made.use({
      read: async () => ({ kind: "paused" }),
      message: () => {},
    });
    await settle();
    assert.match(v.view.webview.html, /is paused because this folder/);
    paused.dispose();
    made.use({ read: async () => courses(), message: () => {} });
    await settle();
    assert.match(v.view.webview.html, /Echo server/);
    // The old source being let go of again takes nothing from the new one.
    paused.dispose();
    assert.match(v.view.webview.html, /Echo server/);
  });

  it("says who is signed in beside its title, and sets the contexts the guide ticks on", async () => {
    const { syncDescription } = await load();
    const made = await bar();
    await syncDescription(async () => "Asha", made.describe);
    const v = fakeView();
    provider.resolveWebviewView(v.view);
    assert.equal(v.view.description, "Asha");
    assert.deepEqual(ran, [
      ["setContext", "veolms.signedIn", true],
      ["setContext", "veolms.signedOut", false],
    ]);
    ran = [];
    await syncDescription(async () => undefined, made.describe);
    assert.equal(v.view.description, undefined);
    assert.deepEqual(ran, [
      ["setContext", "veolms.signedIn", false],
      ["setContext", "veolms.signedOut", true],
    ]);
  });

  it("tells whether it can be seen, and shows itself", async () => {
    const made = await bar();
    let changes = 0;
    made.onVisibility(() => changes++);
    assert.equal(made.visible(), false);
    const v = fakeView();
    provider.resolveWebviewView(v.view);
    assert.equal(made.visible(), true);
    v.hide();
    assert.equal(made.visible(), false);
    v.dispose();
    assert.equal(changes, 3);
    await made.show();
    assert.deepEqual(ran.at(-1), ["workbench.view.extension.veolms"]);
  });

  it("asked right after a change, waits for the new list instead of giving the old one", async () => {
    const made = await bar();
    const v = fakeView();
    provider.resolveWebviewView(v.view);
    let title = "Echo server";
    made.use({
      read: async () => {
        await settle();
        return courses(title);
      },
      message: () => {},
    });
    await made.courses();
    title = "Sum";
    made.redraw();
    assert.match(JSON.stringify(await made.courses()), /"Sum"/);
  });

  it("says whether every course could be read", async () => {
    const made = await bar();
    let answer = courses();
    made.use({ read: async () => answer, message: () => {} });
    await made.courses();
    assert.equal(made.complete(), true);
    answer = {
      kind: "courses",
      courses: [],
      failed: [{ id: "x", title: "X", text: "Could not load." }],
    };
    made.redraw();
    await made.courses();
    assert.equal(made.complete(), false);
  });

  it("gives its courses even when it was never shown, and reads again after a change", async () => {
    const made = await bar();
    let reads = 0;
    let answer: BarModel = { kind: "error", text: "offline" };
    made.use({
      read: async () => {
        reads++;
        return answer;
      },
      message: () => {},
    });
    assert.deepEqual(await made.courses(), []);
    answer = courses();
    assert.equal((await made.courses())[0]!.id, "node");
    const before = reads;
    await made.courses();
    assert.equal(reads, before);
    made.redraw(); // nothing to draw on: only forgotten
    assert.equal(reads, before);
    await made.courses();
    assert.equal(reads, before + 1);
  });
});

describe("opening a lab, as the list shows it", () => {
  const marked = (html: string) =>
    [...html.matchAll(/data-id="(\w+)" aria-current="true"/g)].map((m) => m[1]);

  it("never goes back to the lab before it, whatever is drawn meanwhile", async () => {
    const { list, at } = await listed();
    const made = await bar();
    const v = fakeView();
    provider.resolveWebviewView(v.view);
    made.use({ read: list.read, message: () => {} });
    await settle();
    const from = v.drawn.length;
    const done = made.opening("a2");
    // Still downloading: another change, and the redraw after a press.
    made.redraw();
    await settle();
    made.repaint();
    // A read that left before the lab was open comes in after it.
    made.redraw();
    made.moveTo("a2");
    done();
    await settle();
    at.lab = "a2";
    made.redraw();
    await settle();
    const after = v.drawn.slice(from);
    assert.ok(after.length > 0);
    for (const html of after) assert.deepEqual(marked(html), ["a2"]);
    assert.doesNotMatch(after.at(-1)!, /aria-busy/);
  });

  it("goes back once when the lab could not be opened, and a later press keeps its own mark", async () => {
    const { list } = await listed();
    const made = await bar();
    const v = fakeView();
    provider.resolveWebviewView(v.view);
    made.use({ read: list.read, message: () => {} });
    await settle();
    const first = made.opening("a2");
    const second = made.opening("a1");
    first();
    assert.match(v.drawn.at(-1)!, /data-id="a1"[^>]*aria-busy/);
    second();
    assert.deepEqual(marked(v.drawn.at(-1)!), ["a1"]);
    assert.doesNotMatch(v.drawn.at(-1)!, /aria-busy/);
  });

  it("moves You're here", async () => {
    const { list, at } = await listed();
    const made = await bar();
    const v = fakeView();
    provider.resolveWebviewView(v.view);
    made.use({ read: list.read, message: () => {} });
    await settle();
    assert.match(v.view.webview.html, /data-id="a1" aria-current="true"/);
    at.lab = "a2";
    made.redraw();
    await settle();
    assert.match(v.view.webview.html, /data-id="a2" aria-current="true"/);
    assert.doesNotMatch(v.view.webview.html, /data-id="a1" aria-current/);
  });

  it("unfolds its course and brings the row into view, once", async () => {
    const { labOpened } = await load();
    const { list, opened, kept, at } = await listed();
    const made = await bar();
    const v = fakeView();
    provider.resolveWebviewView(v.view);
    kept.set("node", false);
    made.use({ read: list.read, message: () => {} });
    await settle();
    assert.match(v.view.webview.html, /aria-expanded="false"/);

    at.lab = "a2";
    await labOpened("node", opened, made.redraw);
    await settle();
    assert.match(v.view.webview.html, /aria-expanded="true"/);
    const first = page(v.view.webview.html);
    assert.equal(first.of("a2").scrolled, 1);
    const second = page(v.view.webview.html, first.kept());
    assert.equal(second.of("a2").scrolled, 0);
    // The learner may fold it again.
    await list.toggle("node");
    made.redraw();
    await settle();
    assert.match(v.view.webview.html, /aria-expanded="false"/);
    // Folded, its row is gone: the same lab opened again comes into view again.
    const folded = page(v.view.webview.html, second.kept());
    await labOpened("node", opened, made.redraw);
    await settle();
    assert.equal(page(v.view.webview.html, folded.kept()).of("a2").scrolled, 1);
  });

  it("a redraw keeps the scroll place and the keyboard, and forgets a keyboard that left", async () => {
    const { list } = await listed();
    const made = await bar();
    const v = fakeView();
    provider.resolveWebviewView(v.view);
    made.use({ read: list.read, message: () => {} });
    await settle();
    const html = v.view.webview.html;

    const before = page(html);
    before.list.scrollTop = 120;
    before.on["list:scroll"]!();
    before.on.focusin!({ target: before.of("a2") });
    before.on.click!({ target: before.of("a2") });
    assert.deepEqual(JSON.parse(JSON.stringify(before.posted)), [
      { type: "ready" },
      { type: "lab", id: "a2" },
    ]);

    const after = page(html, before.kept());
    assert.equal(after.list.scrollTop, 120);
    assert.equal(after.of("a2").focused, 1);
    assert.equal(after.of("a1").focused, 0);

    // A new page that does not have the keyboard yet waits for it: it never takes it from the editor.
    const waiting = page(html, before.kept(), false);
    assert.equal(waiting.of("a2").focused, 0);
    waiting.on.focus!();
    assert.equal(waiting.of("a2").focused, 1);

    before.on.blur!();
    assert.equal(page(html, before.kept()).of("a2").focused, 0);
  });
});

describe("the list's one page", () => {
  const site = "https://a.example.com";

  async function shown(read: () => Promise<BarModel | undefined>) {
    const made = await bar();
    const v = fakeView();
    provider.resolveWebviewView(v.view);
    made.use({ read, message: () => {} });
    await settle();
    return { made, v };
  }
  const pages = (v: ReturnType<typeof fakeView>) =>
    v.drawn.filter((html) => html.startsWith("<!doctype")).length;

  it("is made once: a change sends only the list's inside, and a page that loads asks for it", async () => {
    let title = "Echo server";
    const { made, v } = await shown(async () => courses(title));
    title = "Sum";
    made.redraw();
    await settle();
    assert.equal(pages(v), 1);
    assert.match(v.view.webview.html, /Sum/);
    const before = v.drawn.length;
    await v.press({ type: "ready" });
    assert.equal(v.drawn.length, before + 1);
    assert.match(v.drawn.at(-1)!, /Sum/);
  });

  it("starts with the list in it when the list is already known", async () => {
    const made = await bar();
    made.use({ read: async () => courses(), message: () => {} });
    await made.courses();
    const v = fakeView();
    provider.resolveWebviewView(v.view);
    assert.match(v.source(), /Echo server/);
    // Another account, or site: not even the page's source keeps it.
    made.clear();
    assert.doesNotMatch(v.source(), /Echo server/);
  });

  it("gives a hidden view the newest, so the page made again shows nothing old", async () => {
    let title = "Echo server";
    const { made, v } = await shown(async () => courses(title));
    v.hide();
    assert.match(v.source(), /Echo server/);
    title = "Sum";
    made.redraw();
    await settle();
    assert.match(v.source(), /Sum/);
    v.show();
    assert.match(v.view.webview.html, /Sum/);
    made.clear();
    assert.doesNotMatch(v.source(), /Sum/);
  });

  it("is drawn right again when an opening is over, also one that failed", async (t) => {
    const { barActions } = await load();
    t.mock.method(console, "error", () => {});
    for (const fails of [false, true]) {
      const made = await bar();
      const v = fakeView();
      provider.resolveWebviewView(v.view);
      let done = () => {};
      let failed = () => {};
      fake.commands = {
        executeCommand: () =>
          new Promise<void>((ok, no) => {
            done = ok;
            failed = () => no(new Error("boom"));
          }),
      };
      t.after(() => void (fake.commands = realCommands));
      made.use({
        read: async () => courses(),
        message: barActions({
          site: () => site,
          toggle: async () => {},
          redraw: made.repaint,
          clear: () => {},
        }),
      });
      await settle();
      const before = v.drawn.length;
      await v.press({ type: "lab", id: "a1" });
      assert.equal(v.drawn.length, before);
      if (fails) failed();
      else done();
      await settle();
      assert.equal(v.drawn.length, before + 1, String(fails));
      fake.commands = realCommands;
    }
  });

  it("folds a course at once, with no read of the site", async () => {
    let reads = 0;
    const { v } = await shown(async () => (reads++, courses()));
    const before = reads;
    await v.press({ type: "course", id: "node" });
    assert.match(v.view.webview.html, /aria-expanded="false"/);
    await v.press({ type: "course", id: "node" });
    assert.match(v.view.webview.html, /aria-expanded="true"/);
    assert.equal(reads, before);
  });

  it("is not read when it was never on screen", async () => {
    const made = await bar();
    let reads = 0;
    made.use({
      read: async () => (reads++, courses()),
      message: () => {},
    });
    await settle();
    assert.equal(reads, 0);
    provider.resolveWebviewView(fakeView().view);
    await settle();
    assert.equal(reads, 1);
  });

  it("draws the saved copy first, and claims nothing from it", async () => {
    const made = await bar();
    const v = fakeView();
    provider.resolveWebviewView(v.view);
    let answer = (_: BarModel) => {};
    made.use({
      read: () => new Promise((done) => (answer = done)),
      saved: async () => courses("Saved copy"),
      message: () => {},
    });
    await settle();
    assert.match(v.view.webview.html, /Saved copy/);
    assert.equal(made.complete(), false);
    let got: unknown;
    const asked = made.courses().then((c) => (got = c));
    await settle();
    assert.equal(got, undefined);
    answer(courses("From the site"));
    await asked;
    assert.match(JSON.stringify(got), /From the site/);
    assert.match(v.view.webview.html, /From the site/);
    assert.equal(made.complete(), true);
  });

  it("never draws the saved copy over the site's answer, or after a clear", async () => {
    const made = await bar();
    const v = fakeView();
    provider.resolveWebviewView(v.view);
    let copy = (_: BarModel) => {};
    const saved = () => new Promise<BarModel>((done) => (copy = done));
    made.use({
      read: async () => courses("From the site"),
      saved,
      message: () => {},
    });
    await settle();
    copy(courses("Saved copy"));
    await settle();
    assert.match(v.view.webview.html, /From the site/);
    made.clear();
    made.use({ read: () => new Promise(() => {}), saved, message: () => {} });
    made.clear();
    copy(courses("Saved copy"));
    await settle();
    assert.match(v.view.webview.html, /Loading your labs…/);
  });
});

describe("a press, in the page itself", () => {
  const html = async (at = "a1") => {
    const { barHtml } = await import("../labs-bar-html.ts");
    const model = courses("Echo server") as Extract<
      BarModel,
      { kind: "courses" }
    >;
    for (const lecture of model.courses[0]!.lectures)
      for (const lab of lecture.labs) lab.here = lab.assignmentId === at;
    return barHtml(model, {
      nonce: "n",
      csp: "x:",
      font: "x:f",
      name: "VeoLMS",
    });
  };

  it("marks the row as on its way at once, and takes the mark off the other", async () => {
    const p = page(await html());
    p.on.click!({ target: p.of("a2") });
    assert.deepEqual([p.of("a2").current, p.of("a2").busy], [true, true]);
    assert.deepEqual([p.of("a1").current, p.of("a1").busy], [false, false]);
    // Pressed, so in view already: the list is not scrolled for it.
    p.on.message!({ data: { type: "draw", html: await html("a2") } });
    assert.equal(p.of("a2").scrolled, 0);
  });

  it("stays where it is when a pressed lab could not be opened", async () => {
    const p = page(await html());
    p.on.click!({ target: p.of("a2") });
    p.on.message!({ data: { type: "draw", html: await html() } });
    assert.deepEqual([p.of("a1").current, p.of("a1").scrolled], [true, 0]);
    // Reached another way later, its row does come into view.
    p.on.message!({ data: { type: "draw", html: await html("a2") } });
    assert.equal(p.of("a2").scrolled, 1);

    // The same when no lab was open before the press.
    const q = page(await html("none"));
    q.on.click!({ target: q.of("a2") });
    q.on.message!({ data: { type: "draw", html: await html("none") } });
    q.on.message!({ data: { type: "draw", html: await html("a2") } });
    assert.equal(q.of("a2").scrolled, 1);
  });

  it("swaps only the list on a draw, keeping the scroll place and the keyboard", async () => {
    const p = page(await html());
    p.list.scrollTop = 120;
    p.on["list:scroll"]!();
    p.on.focusin!({ target: p.of("a2") });
    p.on.message!({
      data: { type: "draw", html: await html("a2") },
    });
    assert.equal(p.list.scrollTop, 120);
    assert.equal(p.of("a2").focused, 1);
    // Newly "here": into view once.
    assert.equal(p.of("a2").scrolled, 1);
    p.on.message!({ data: { type: "draw", html: await html("a2") } });
    assert.equal(p.of("a2").scrolled, 0);
  });

  it("never takes the keyboard from the editor on a draw", async () => {
    const p = page(await html(), { focus: "lab a2" }, false);
    p.on.message!({ data: { type: "draw", html: await html() } });
    assert.equal(p.of("a2").focused, 0);
  });
});
