import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { columnOf, createFocusMode, type TabsPort } from "../focus-mode.ts";
import { id } from "../flavour.ts";

type Tab = { path: string; dirty: boolean; active: boolean };

function setup(
  tabs: Tab[],
  opts: {
    setting?: unknown;
    folders?: string[];
    store?: Map<string, unknown>;
    failOn?: string;
    failShow?: string;
  } = {},
) {
  const calls: string[] = [];
  const store = opts.store ?? new Map<string, unknown>();
  const shown: { paths: string[]; active?: string }[] = [];
  const compares: string[][] = [];
  let open = [...tabs];
  let setting = opts.setting;
  const tabsPort: TabsPort = {
    open: () => open.map((t) => ({ ...t })),
    close: async (paths) => {
      calls.push(`close:${paths.join(",")}`);
      open = open.filter((t) => !paths.includes(t.path));
    },
    closeCompares: async (paths) => void compares.push(paths),
    show: async (paths, active) => {
      if (opts.failShow && paths.includes(opts.failShow))
        throw new Error("gone");
      shown.push({ paths, active });
      for (const path of paths)
        if (!open.some((t) => t.path === path))
          open.push({ path, dirty: false, active: false });
    },
  };
  const mode = createFocusMode({
    commands: {
      executeCommand: (async (c: string, ...a: unknown[]) => {
        if (c === opts.failOn) throw new Error("boom");
        calls.push(a.length ? `${c}:${a.join(",")}` : c);
      }) as never,
    },
    state: {
      get: (k: string) => store.get(k),
      update: async (k: string, v: unknown) =>
        void (v === undefined ? store.delete(k) : store.set(k, v)),
      keys: () => [...store.keys()],
    } as never,
    tabs: tabsPort,
    activityBar: {
      saved: () => setting,
      set: async (v) => {
        calls.push(`activityBar:${String(v)}`);
        setting = v;
      },
    },
    folders: () => opts.folders ?? ["/w"],
    status: {
      show: () => calls.push("status:show"),
      hide: () => calls.push("status:hide"),
    },
    reveal: async () => void calls.push("reveal"),
  });
  return {
    mode,
    calls,
    store,
    shown,
    compares,
    tabs: tabsPort,
    setting: () => setting,
  };
}

const lab = { folder: "/w/lab", files: ["/w/lab/a.js"] };
const tabs: Tab[] = [
  { path: "/w/lab/a.js", dirty: false, active: false },
  { path: "/w/other.md", dirty: false, active: true },
  { path: "/w/draft.txt", dirty: true, active: false },
];

describe("focus mode", () => {
  it("enter saves the open tabs and hides only what was visible", async () => {
    const t = setup(tabs, { setting: undefined });
    await t.mode.enter(lab);
    assert.deepEqual(t.store.get("focus:saved"), {
      openTabs: ["/w/lab/a.js", "/w/other.md", "/w/draft.txt"],
      activeTab: "/w/other.md",
      sideBarVisible: true,
      activityBarSetting: undefined,
      folders: ["/w"],
    });
    assert.ok(t.calls.includes("close:/w/other.md"));
    assert.ok(t.calls.includes("workbench.action.closeSidebar"));
    assert.ok(t.calls.includes("workbench.action.closeAuxiliaryBar"));
    assert.ok(t.calls.includes(`setContext:${id("focus")},true`));
    assert.ok(t.calls.includes("activityBar:hidden"));
    assert.ok(t.calls.includes("reveal"));
    assert.ok(t.calls.includes("status:show"));
    assert.ok(!t.calls.includes("workbench.action.closeAllEditors"));
  });

  it("unsaved files are never closed", async () => {
    const t = setup(tabs);
    await t.mode.enter(lab);
    const closed = t.calls.filter((c) => c.startsWith("close:")).join();
    assert.ok(!closed.includes("draft.txt"));
    assert.ok(!closed.includes("a.js"));
  });

  it("leave reopens the saved tabs and shows what enter hid", async () => {
    const t = setup(tabs, { setting: "side" });
    await t.mode.enter(lab);
    t.calls.length = 0;
    await t.mode.leave();
    assert.deepEqual(t.shown, [
      { paths: ["/w/lab/a.js"], active: undefined },
      { paths: ["/w/draft.txt"], active: undefined },
      { paths: ["/w/other.md"], active: "/w/other.md" },
    ]);
    assert.ok(t.calls.includes("workbench.action.focusSideBar"));
    assert.ok(
      t.calls.indexOf("workbench.action.focusActiveEditorGroup") >
        t.calls.indexOf("workbench.action.focusSideBar"),
    );
    assert.ok(t.calls.includes("activityBar:side"));
    assert.ok(t.calls.includes(`setContext:${id("focus")},false`));
    assert.ok(t.calls.includes("status:hide"));
    assert.equal(t.store.has("focus:saved"), false);
  });

  it("leave puts back an activity bar setting that was never set", async () => {
    const t = setup(tabs, { setting: undefined });
    await t.mode.enter(lab);
    await t.mode.leave();
    assert.equal(t.setting(), undefined);
  });

  it("leave without enter does nothing", async () => {
    const t = setup(tabs);
    await t.mode.leave();
    assert.deepEqual(t.calls, []);
    assert.deepEqual(t.shown, []);
  });

  it("entering again keeps the first saved layout and only switches files", async () => {
    const t = setup(tabs, { setting: "top" });
    await t.mode.enter(lab);
    const first = structuredClone(t.store.get("focus:saved"));
    await t.mode.enter({ folder: "/w/lab2", files: ["/w/lab2/b.js"] });
    assert.deepEqual(t.store.get("focus:saved"), first);
    assert.deepEqual(t.shown, [
      { paths: ["/w/lab2/b.js"], active: "/w/lab2/b.js" },
    ]);
    assert.equal(t.calls.filter((c) => c === "activityBar:hidden").length, 1);
    await t.mode.leave();
    assert.equal(t.setting(), "top");
  });

  it("a lab opened while focus is already on brings its panel up, a quiz does not", async () => {
    const t = setup(tabs);
    const reveals = () => t.calls.filter((c) => c === "reveal").length;
    await t.mode.enter({ folder: "/w/quiz", files: [] });
    t.calls.length = 0;
    await t.mode.enter({ folder: "/w/quiz2", files: [] });
    assert.equal(reveals(), 0);
    await t.mode.enter(lab);
    assert.equal(reveals(), 1);
  });

  it("leaving after a switch ends on the new lab's tab, not the first lab's", async () => {
    const t = setup([
      { path: "/w/lab/a.js", dirty: false, active: true },
      { path: "/w/other.md", dirty: false, active: false },
    ]);
    await t.mode.enter(lab);
    await t.mode.enter({ folder: "/w/lab2", files: ["/w/lab2/b.js"] });
    t.shown.length = 0;
    await t.mode.leave();
    assert.deepEqual(t.shown.at(-1), {
      paths: ["/w/lab2/b.js"],
      active: "/w/lab2/b.js",
    });
  });

  it("a switch to another lab also closes the old lab's answer and attempt compare tabs, not the new lab's", async () => {
    const t = setup([{ path: "/w/mine.txt", dirty: false, active: true }]);
    await t.mode.enter({
      folder: "/w/lab1",
      files: ["/w/lab1/a.js", "/w/lab1/b.js"],
    });
    await t.mode.enter({ folder: "/w/lab2", files: ["/w/lab1/b.js"] });
    assert.deepEqual(t.compares, [["/w/lab1/a.js"]]);
  });

  const lastClose = (calls: string[]) =>
    calls.filter((c) => c.startsWith("close:")).at(-1);

  it("entering another lab while in focus closes the first lab's clean tabs and keeps unsaved ones", async () => {
    const t = setup([
      { path: "/w/lab1/a.js", dirty: false, active: false },
      { path: "/w/lab1/notes.js", dirty: true, active: false },
      { path: "/w/mine.txt", dirty: false, active: true },
    ]);
    await t.mode.enter({
      folder: "/w/lab1",
      files: ["/w/lab1/a.js", "/w/lab1/notes.js"],
    });
    await t.mode.enter({ folder: "/w/lab2", files: ["/w/lab2/b.js"] });
    assert.equal(lastClose(t.calls), "close:/w/lab1/a.js");
    assert.deepEqual(t.shown.at(-1), {
      paths: ["/w/lab2/b.js"],
      active: "/w/lab2/b.js",
    });
  });

  it("moving from a lab to a quiz closes the lab's clean tabs and keeps unsaved ones", async () => {
    const t = setup([
      { path: "/w/lab1/a.js", dirty: false, active: false },
      { path: "/w/lab1/b.js", dirty: true, active: false },
    ]);
    await t.mode.enter({
      folder: "/w/lab1",
      files: ["/w/lab1/a.js", "/w/lab1/b.js"],
    });
    await t.mode.enter({ folder: "/w/quiz", files: [] });
    assert.equal(t.calls.at(-1), "close:/w/lab1/a.js");
  });

  it("a tab the learner opens after entering stays open when switching labs", async () => {
    const t = setup([{ path: "/w/lab1/a.js", dirty: false, active: true }]);
    await t.mode.enter({ folder: "/w/lab1", files: ["/w/lab1/a.js"] });
    await t.tabs.show(["/w/mine.txt"]);
    await t.mode.enter({ folder: "/w/lab2", files: ["/w/lab2/b.js"] });
    assert.equal(lastClose(t.calls), "close:/w/lab1/a.js");
  });

  it("labs sharing a file keep it open and close only the old-only clean file", async () => {
    const t = setup([]);
    await t.mode.enter({
      folder: "/w/lab1",
      files: ["/w/shared.js", "/w/lab1/a.js"],
    });
    await t.tabs.show(["/w/shared.js", "/w/lab1/a.js"]);
    await t.mode.enter({
      folder: "/w/lab2",
      files: ["/w/shared.js", "/w/lab2/b.js"],
    });
    assert.equal(lastClose(t.calls), "close:/w/lab1/a.js");
  });

  it("restoreIfLeftOpen restores a layout saved before VS Code closed", async () => {
    const first = setup(tabs, { setting: "side" });
    await first.mode.enter(lab);
    const second = setup([], { store: first.store, setting: "hidden" });
    await second.mode.restoreIfLeftOpen();
    assert.equal(second.setting(), "side");
    assert.equal(second.shown.length, 3);
    assert.equal(first.store.has("focus:saved"), false);
  });

  it("restoreIfLeftOpen in another window fixes the setting, reopens no tabs, clears the record", async () => {
    const first = setup(tabs, { folders: ["/w"], setting: "side" });
    await first.mode.enter(lab);
    const second = setup([], {
      store: first.store,
      folders: ["/elsewhere"],
      setting: "hidden",
    });
    await second.mode.restoreIfLeftOpen();
    assert.equal(second.setting(), "side");
    assert.deepEqual(second.shown, []);
    assert.equal(first.store.has("focus:saved"), false);
  });

  it("leave ignores another window's record; enter saves fresh", async () => {
    const first = setup(tabs, { folders: ["/w"] });
    await first.mode.enter(lab);
    const second = setup(tabs, { store: first.store, folders: ["/elsewhere"] });
    await second.mode.leave();
    assert.equal(second.calls.length, 0);
    assert.equal(first.store.has("focus:saved"), true);
    await second.mode.enter(lab);
    assert.deepEqual(
      (first.store.get("focus:saved") as { folders: string[] }).folders,
      ["/elsewhere"],
    );
    assert.ok(second.calls.includes("workbench.action.closeSidebar"));
  });

  it("a tab that cannot be reopened does not stop leave or keep the setting hidden", async () => {
    const t = setup(tabs, { setting: "side", failShow: "/w/draft.txt" });
    await t.mode.enter(lab);
    await t.mode.leave();
    assert.equal(t.setting(), "side");
    assert.ok(t.shown.some((s) => s.active === "/w/other.md"));
    assert.equal(t.store.has("focus:saved"), false);
    assert.ok(t.calls.includes(`setContext:${id("focus")},false`));
  });

  it("enter that fails part-way puts everything back", async () => {
    const t = setup(tabs, {
      setting: "side",
      failOn: "workbench.action.closeAuxiliaryBar",
    });
    await assert.rejects(t.mode.enter(lab), /boom/);
    assert.equal(t.setting(), "side");
    assert.equal(t.store.has("focus:saved"), false);
    assert.ok(t.calls.includes("status:hide"));
  });

  it("a leave pressed while entering waits, then undoes all of it", async () => {
    const t = setup(tabs, { setting: "side" });
    const entering = t.mode.enter(lab);
    await Promise.all([entering, t.mode.leave()]);
    assert.equal(t.setting(), "side");
    assert.equal(t.store.has("focus:saved"), false);
    assert.equal(t.calls.at(-1), "status:hide");
  });

  it("a lab file reported with a lowercase drive letter is not closed", async (ctx) => {
    if (process.platform !== "win32" && process.platform !== "darwin")
      return ctx.skip();
    const t = setup([
      { path: "C:\\w\\lab\\a.js", dirty: false, active: true },
      { path: "C:\\w\\x.md", dirty: false, active: false },
    ]);
    await t.mode.enter({
      folder: "c:\\w\\lab",
      files: ["c:\\w\\lab\\a.js"],
    });
    assert.deepEqual(
      t.calls.filter((c) => c.startsWith("close:")),
      ["close:C:\\w\\x.md"],
    );
  });
});

describe("columnOf", () => {
  const tab = (fsPath: string, scheme = "file") => ({
    input: { uri: { scheme, fsPath } },
  });

  it("finds the group holding the file, behind another tab too", () => {
    const groups = [
      { viewColumn: 1, tabs: [tab("/w/notes.md")] },
      { viewColumn: 2, tabs: [tab("/w/other.js"), tab("/w/lab/a.js")] },
    ];
    assert.equal(columnOf("/w/lab/a.js", groups), 2);
  });

  it("takes only the file itself: not a compare, a webview or a git copy", () => {
    const groups = [
      {
        viewColumn: 2,
        tabs: [
          { input: undefined },
          { input: { viewType: "page" } },
          { input: { modified: { scheme: "file", fsPath: "/w/lab/a.js" } } },
          tab("/w/lab/a.js", "git"),
        ],
      },
    ];
    assert.equal(columnOf("/w/lab/a.js", groups), undefined);
  });
});
