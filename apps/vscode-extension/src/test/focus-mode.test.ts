import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { columnOf, restoreFocusLeftOver } from "../focus-mode.ts";

type Saved = {
  openTabs: string[];
  activeTab?: string;
  sideBarVisible: boolean;
  activityBarSetting?: unknown;
  folders: string[];
};

/** What focus mode (removed) left in global state when VS Code closed during it. */
const record: Saved = {
  openTabs: ["/w/lab/a.js", "/w/other.md", "/w/draft.txt"],
  activeTab: "/w/other.md",
  sideBarVisible: true,
  activityBarSetting: "side",
  folders: ["/w"],
};

async function restore(
  saved: Saved | undefined,
  opts: { folders?: string[]; failShow?: string } = {},
) {
  const calls: string[] = [];
  const store = new Map<string, unknown>(saved ? [["focus:saved", saved]] : []);
  const shown: { paths: string[]; active?: string }[] = [];
  let setting: unknown = "hidden";
  await restoreFocusLeftOver({
    commands: {
      executeCommand: (async (c: string) => void calls.push(c)) as never,
    },
    state: {
      get: (k: string) => store.get(k),
      update: async (k: string, v: unknown) =>
        void (v === undefined ? store.delete(k) : store.set(k, v)),
      keys: () => [...store.keys()],
    } as never,
    tabs: {
      show: async (paths, active) => {
        if (opts.failShow && paths.includes(opts.failShow))
          throw new Error("gone");
        shown.push({ paths, active });
      },
    },
    activityBar: { set: async (v) => void (setting = v) },
    folders: () => opts.folders ?? ["/w"],
  });
  return { calls, store, shown, setting: () => setting };
}

describe("a layout left over from focus mode", () => {
  it("comes back once: the activity bar, the tabs and the side bar", async () => {
    const t = await restore(record);
    assert.equal(t.setting(), "side");
    assert.deepEqual(t.shown, [
      { paths: ["/w/lab/a.js"], active: undefined },
      { paths: ["/w/draft.txt"], active: undefined },
      { paths: ["/w/other.md"], active: "/w/other.md" },
    ]);
    assert.deepEqual(t.calls, [
      "workbench.action.focusSideBar",
      "workbench.action.focusActiveEditorGroup",
    ]);
    assert.equal(t.store.has("focus:saved"), false);
  });

  it("puts back an activity bar setting that was never set", async () => {
    const t = await restore({ ...record, activityBarSetting: undefined });
    assert.equal(t.setting(), undefined);
  });

  it("in another window fixes the setting, reopens no tabs, clears the record", async () => {
    const t = await restore(record, { folders: ["/elsewhere"] });
    assert.equal(t.setting(), "side");
    assert.deepEqual(t.shown, []);
    assert.equal(t.store.has("focus:saved"), false);
  });

  it("a tab that cannot be reopened does not stop the rest or keep the setting hidden", async () => {
    const t = await restore(record, { failShow: "/w/draft.txt" });
    assert.equal(t.setting(), "side");
    assert.ok(t.shown.some((s) => s.active === "/w/other.md"));
    assert.equal(t.store.has("focus:saved"), false);
  });

  it("a setting that cannot be put back is tried again, and no tab opens twice", async () => {
    const store = new Map<string, unknown>([["focus:saved", record]]);
    const shown: string[] = [];
    let setting: unknown = "hidden";
    let writable = false;
    const start = (folders: string[]) =>
      restoreFocusLeftOver({
        commands: { executeCommand: (async () => {}) as never },
        state: {
          get: (k: string) => store.get(k),
          update: async (k: string, v: unknown) =>
            void (v === undefined ? store.delete(k) : store.set(k, v)),
        } as never,
        tabs: { show: async (paths) => void shown.push(...paths) },
        activityBar: {
          set: async (v) => {
            if (!writable) throw new Error("settings.json has errors");
            setting = v;
          },
        },
        folders: () => folders,
      });
    // Another window first: the tabs are still its own window's to reopen.
    await assert.rejects(start(["/elsewhere"]));
    assert.deepEqual(shown, []);
    await assert.rejects(start(["/w"]));
    assert.equal(shown.length, 3);
    writable = true;
    await start(["/w"]);
    assert.equal(setting, "side");
    assert.equal(shown.length, 3);
    assert.equal(store.has("focus:saved"), false);
  });

  it("with no record does nothing", async () => {
    const t = await restore(undefined);
    assert.equal(t.setting(), "hidden");
    assert.deepEqual(t.calls, []);
    assert.deepEqual(t.shown, []);
  });
});

it("nothing in the extension hides the side bars", () => {
  const src = fileURLToPath(new URL("..", import.meta.url));
  for (const name of readdirSync(src).filter((f) => f.endsWith(".ts"))) {
    const text = readFileSync(join(src, name), "utf8");
    // strip-view.ts holds the one button the learner presses to show or hide the list.
    if (name !== "strip-view.ts")
      assert.ok(!text.includes("closeSidebar"), name);
    assert.ok(!text.includes("closeAuxiliaryBar"), name);
    assert.doesNotMatch(
      text,
      /activityBar[\w.]*["']?\s*[,(]\s*["']hidden["']/,
      name,
    );
  }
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
