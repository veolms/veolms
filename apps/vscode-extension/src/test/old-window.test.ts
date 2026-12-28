import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";

// The module imports VS Code itself: stand in the little of it that it uses.
type Tree = {
  getChildren(item?: unknown): { label: string; command?: unknown }[];
};
let known: string[] = [];
let picked: string | undefined;
let ran: string[] = [];
let asked: string[] = [];
let trees: Record<string, Tree> = {};
let words: { message?: string } = {};
(globalThis as { fakeOldVscode?: unknown }).fakeOldVscode = {
  commands: {
    getCommands: async () => known,
    executeCommand: async (name: string) => void ran.push(name),
  },
  ThemeIcon: class {},
  TreeItem: class {
    label: string;
    constructor(label: string) {
      this.label = label;
    }
  },
  window: {
    registerTreeDataProvider: (name: string, tree: Tree) => {
      trees[name] = tree;
      return { dispose() {} };
    },
    createTreeView: (name: string, o: { treeDataProvider: Tree }) => {
      trees[name] = o.treeDataProvider;
      return words;
    },
    showInformationMessage: async (text: string) => {
      asked.push(text);
      return picked;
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
          source: "module.exports = globalThis.fakeOldVscode",
          shortCircuit: true,
        }
      : next(url, context),
});

async function start(commands: string[], pick?: string) {
  [known, picked, ran, asked, trees, words] = [commands, pick, [], [], {}, {}];
  const { finishUpdate } = await import("../old-window.ts");
  await finishUpdate({ push: () => 0 } as never);
}

describe("a window that still shows the version from before an update", () => {
  it("says in the empty list what to press, and the press reloads the window", async () => {
    await start(["veolms.courses.focus"]);
    assert.match(words.message ?? "", /was updated/);
    const rows = trees["veolms.courses"]!.getChildren();
    assert.deepEqual(
      rows.map((row) => [row.label, row.command]),
      [
        [
          "Reload window",
          { command: "workbench.action.reloadWindow", title: "Reload window" },
        ],
      ],
    );
    assert.equal(asked.length, 1);
    assert.deepEqual(ran, [], "never reloads by itself");
    assert.equal(
      trees["veolms.room"],
      undefined,
      "a view this window does not know",
    );
  });

  it("reloads from the notice too", async () => {
    await start([], "Reload window");
    assert.deepEqual(ran, ["workbench.action.reloadWindow"]);
  });

  it("says nothing in a window that knows this version", async () => {
    const known = ["veolms.courses.focus", "veolms.room.focus"];
    await start([...known, "veolms.listRoom.focus"]);
    assert.deepEqual([asked, ran], [[], []]);
    assert.deepEqual(Object.keys(trees), ["veolms.room", "veolms.listRoom"]);
    await start(known);
    assert.deepEqual([asked, Object.keys(trees)], [[], ["veolms.room"]]);
  });
});
