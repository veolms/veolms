import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createFocusMode, type TabsPort } from "../focus-mode.ts";
import { id } from "../flavour.ts";

type Tab = { path: string; dirty: boolean; active: boolean };

function setup(
  tabs: Tab[],
  opts: {
    setting?: unknown;
    folders?: string[];
    store?: Map<string, unknown>;
  } = {},
) {
  const calls: string[] = [];
  const store = opts.store ?? new Map<string, unknown>();
  const shown: { paths: string[]; active?: string }[] = [];
  let open = [...tabs];
  let setting = opts.setting;
  const tabsPort: TabsPort = {
    open: () => open.map((t) => ({ ...t })),
    close: async (paths) => {
      calls.push(`close:${paths.join(",")}`);
      open = open.filter((t) => !paths.includes(t.path));
    },
    show: async (paths, active) => {
      shown.push({ paths, active });
    },
  };
  const mode = createFocusMode({
    commands: {
      executeCommand: (async (c: string, ...a: unknown[]) => {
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
    setting: () => setting,
    open: () => open,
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
      activityBarVisible: true,
      activityBarSetting: undefined,
      panelVisible: true,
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
      {
        paths: ["/w/lab/a.js", "/w/other.md", "/w/draft.txt"],
        active: "/w/other.md",
      },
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
    assert.deepEqual(t.shown.at(-1), {
      paths: ["/w/lab2/b.js"],
      active: "/w/lab2/b.js",
    });
    assert.equal(t.calls.filter((c) => c === "activityBar:hidden").length, 1);
    await t.mode.leave();
    assert.equal(t.setting(), "top");
  });

  it("restoreIfLeftOpen restores a layout saved before VS Code closed", async () => {
    const first = setup(tabs, { setting: "side" });
    await first.mode.enter(lab);
    const second = setup([], { store: first.store, setting: "hidden" });
    await second.mode.restoreIfLeftOpen();
    assert.equal(second.setting(), "side");
    assert.equal(second.shown.length, 1);
    assert.equal(first.store.has("focus:saved"), false);
  });

  it("restoreIfLeftOpen leaves another window's record alone", async () => {
    const first = setup(tabs, { folders: ["/w"] });
    await first.mode.enter(lab);
    const second = setup([], { store: first.store, folders: ["/elsewhere"] });
    await second.mode.restoreIfLeftOpen();
    assert.deepEqual(second.calls, []);
    assert.equal(first.store.has("focus:saved"), true);
  });
});
