import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const read = (path: string) =>
  readFileSync(new URL(path, import.meta.url), "utf8");
const manifest = JSON.parse(read("../../package.json"));

const ids = (source: string, pattern: RegExp) =>
  [...source.matchAll(pattern)].map((m) => m[1]!);
const registered = ids(
  read("../extension.ts"),
  /registerCommand\(\s*"([^"]+)"/g,
);

describe("package.json against the code", () => {
  it("wakes the extension for a vscode:// link", () => {
    assert.ok(manifest.activationEvents?.includes("onUri"));
  });

  it("declares every command the code registers", () => {
    assert.ok(registered.length > 0);
    const declared = manifest.contributes.commands.map(
      (c: { command: string }) => c.command,
    );
    for (const id of registered)
      assert.ok(
        declared.includes(id),
        `${id} is registered but not in contributes.commands`,
      );
  });

  it("registers every command the tree points a click at", () => {
    const used = ids(read("../tree-model.ts"), /"(veolms\.[A-Za-z]+)"/g);
    assert.ok(used.length > 0);
    for (const id of used)
      assert.ok(
        registered.includes(id),
        `${id} is used by the tree but never registered`,
      );
  });

  it("keeps commands that only the tree calls out of the Command Palette", () => {
    const hidden = manifest.contributes.menus.commandPalette
      .filter((m: { when: string }) => m.when === "false")
      .map((m: { command: string }) => m.command);
    for (const id of ["veolms.open", "veolms.lockedInfo"])
      assert.ok(hidden.includes(id), id);
  });
});
