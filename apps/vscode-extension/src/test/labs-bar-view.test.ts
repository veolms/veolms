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
  const view = {
    visible: true,
    description: undefined as string | undefined,
    webview: {
      cspSource: "x:",
      options: {} as { localResourceRoots?: unknown[] },
      set html(text: string) {
        drawn.push(text);
      },
      get html() {
        return drawn.at(-1) ?? "";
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
    press: async (m: unknown) => {
      press(m);
      await settle();
    },
    hide: () => {
      view.visible = false;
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
  });
  const buttons = [
    ...html.matchAll(
      /<button type="button"[^>]*?data-type="(\w+)"(?: data-id="([^"]*)")?([^>]*)>/g,
    ),
  ].map(button);
  const list = {
    scrollTop: 0,
    addEventListener: (name: string, fn: () => void) =>
      (on[`list:${name}`] = fn),
  };
  runInNewContext(script, {
    acquireVsCodeApi: () => ({
      getState: () => kept,
      setState: (s: object) => (kept = { ...s }),
      postMessage: (m: unknown) => posted.push(m),
    }),
    innerWidth: 300,
    outerWidth: 1452,
    addEventListener: (name: string, fn: () => void) => (on[name] = fn),
    document: {
      hasFocus: () => hasKeyboard,
      querySelector: (q: string) =>
        q === ".list" ? list : (buttons.find((b) => b.current) ?? null),
      querySelectorAll: () => buttons,
      addEventListener: (name: string, fn: () => void) => (on[name] = fn),
    },
  });
  const of = (id: string) => buttons.find((b) => b.dataset.id === id)!;
  return { list, of, on, posted, kept: () => kept };
}

describe("the width of the labs list", () => {
  it("goes to whoever fills the list, once it is a real size", async () => {
    const made = await bar();
    const v = fakeView();
    provider.resolveWebviewView(v.view);
    const sizes: unknown[] = [];
    made.use({
      read: async () => courses(),
      message: () => assert.fail("a size is no press"),
      sized: (size) => void sizes.push(size),
    });
    await v.press({ type: "size", width: 170, windowWidth: 1452 });
    await v.press({ type: "size", width: "wide", windowWidth: 1452 });
    await v.press({ type: "size" });
    assert.deepEqual(sizes, [{ width: 170, windowWidth: 1452 }]);
  });
});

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
      { type: "size", width: 300, windowWidth: 1452 },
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
