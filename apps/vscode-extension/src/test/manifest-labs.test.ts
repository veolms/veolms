import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import procodrr from "../../flavours/procodrr.json" with { type: "json" };
import veolms from "../../flavours/veolms.json" with { type: "json" };
import { makeManifest } from "../manifest.ts";

const base = JSON.parse(
  readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
);
const pro = makeManifest(base, procodrr) as any;
const veo = makeManifest(base, veolms) as any;

const inMenu = (m: any, menu: string, command: string) =>
  m.contributes.menus[menu].filter(
    (e: { command: string }) => e.command === command,
  );

describe("lab commands in the manifest", () => {
  it("declares the lab commands and leaves no veolms in the ProCodrr build", () => {
    const declared = pro.contributes.commands.map((c: any) => c.command);
    for (const name of ["setupCourse", "openLab", "runCheck", "runFile"])
      assert.ok(declared.includes(`procodrr.${name}`), name);
    assert.ok(!JSON.stringify(pro).includes("veolms"));
  });

  it("points every menu entry at a declared command", () => {
    for (const m of [pro, veo]) {
      const declared = m.contributes.commands.map((c: any) => c.command);
      for (const menu of [
        "view/item/context",
        "editor/title",
        "commandPalette",
      ])
        for (const e of m.contributes.menus[menu])
          assert.ok(declared.includes(e.command), `${menu}: ${e.command}`);
    }
  });

  it("puts the buttons on the rows they belong to", () => {
    const [setup] = inMenu(pro, "view/item/context", "procodrr.setupCourse");
    assert.ok(setup.when.endsWith("viewItem == course-labs"));
    const [entry] = inMenu(pro, "view/item/context", "procodrr.runCheck");
    assert.ok(entry.when.includes("viewItem == lab"));
    assert.ok(entry.group.startsWith("inline"));
  });

  it("shows Run with Node for a runnable file, but never inside a lab", () => {
    for (const menu of ["editor/title", "commandPalette"]) {
      const [entry] = inMenu(pro, menu, "procodrr.runFile");
      assert.equal(
        entry.when,
        menu === "commandPalette"
          ? "procodrr.runnable && !procodrr.inLab && !procodrr.paused"
          : "procodrr.runnable && !procodrr.inLab",
      );
    }
  });

  it("shows Run & check in the editor title only inside a lab", () => {
    const [entry] = inMenu(pro, "editor/title", "procodrr.runCheck");
    assert.equal(entry.when, "procodrr.inLab");
    assert.equal(entry.group, "navigation");
  });

  it("puts the history button on the Lab panel, for past attempts", () => {
    for (const [m, prefix] of [
      [pro, "procodrr"],
      [veo, "veolms"],
    ] as const) {
      const name = `${prefix}.attempts`;
      const [entry] = inMenu(m, "view/title", name);
      assert.equal(entry.when, `view == ${prefix}.strip && !${prefix}.paused`);
      assert.equal(entry.group, "navigation");
      const cmd = m.contributes.commands.find((c: any) => c.command === name);
      assert.equal(cmd.title, "Your attempts");
      assert.equal(cmd.icon, "$(history)");
      const [palette] = inMenu(m, "commandPalette", name);
      assert.equal(palette.when, `${prefix}.inLab && !${prefix}.paused`);
    }
  });

  it("Ctrl+Enter runs the check only inside a lab", () => {
    const keys = pro.contributes.keybindings.filter(
      (k: any) => k.command === "procodrr.runCheck",
    );
    assert.equal(keys.length, 1);
    assert.equal(keys[0].key, "ctrl+enter");
    assert.equal(keys[0].mac, "cmd+enter");
    assert.equal(keys[0].when, "procodrr.inLab");
    const cmd = pro.contributes.commands.find(
      (c: any) => c.command === "procodrr.runCheck",
    );
    assert.equal(cmd.title, "Run & check");
    assert.equal(cmd.icon, "$(play)");
  });

  it("Esc Esc leaves focus only when Esc has no other job", () => {
    const [key] = pro.contributes.keybindings.filter(
      (k: any) => k.command === "procodrr.leaveFocus",
    );
    assert.equal(key.key, "escape escape");
    for (const part of [
      "procodrr.focus",
      "!findWidgetVisible",
      "!suggestWidgetVisible",
      "!parameterHintsVisible",
      "!renameInputVisible",
      "!inSnippetMode",
      "!editorHasMultipleSelections",
      "!terminalFocus",
      "!inQuickOpen",
    ])
      assert.ok(key.when.split(" && ").includes(part), part);
  });

  it("Esc Esc gives way to every Esc job of VS Code's own", () => {
    // An extension chord takes the first Esc whenever its when holds (keybindingResolver.resolve),
    // so each of these keys must switch the chord off.
    const [key] = pro.contributes.keybindings.filter(
      (k: any) => k.command === "procodrr.leaveFocus",
    );
    for (const part of [
      "editorTextFocus",
      "!editorHasSelection",
      "!inlineSuggestionVisible",
      "!referenceSearchVisible",
      "!testing.isPeekVisible",
      "!editorHoverVisible",
      "!notificationToastsVisible",
      "!markersNavigationVisible",
      "!breakpointWidgetVisible",
      "!exceptionWidgetVisible",
      "!linkedEditingInputVisible",
    ])
      assert.ok(key.when.split(" && ").includes(part), part);
  });

  it("keeps the commands that need arguments out of the Command Palette", () => {
    const hidden = pro.contributes.menus.commandPalette
      .filter((e: any) => e.when === "false")
      .map((e: any) => e.command);
    for (const name of ["setupCourse", "openLab", "continue"])
      assert.ok(hidden.includes(`procodrr.${name}`), name);
  });
});

describe("Download for offline in the manifest", () => {
  it("is on section rows only (hover icon and right-click menu), and hidden from the palette", () => {
    for (const [m, prefix] of [
      [pro, "procodrr"],
      [veo, "veolms"],
    ] as const) {
      const name = `${prefix}.downloadSection`;
      const rows = inMenu(m, "view/item/context", name);
      assert.deepEqual(rows.map((r: any) => r.group).sort(), [
        "inline",
        "offline@1",
      ]);
      for (const row of rows)
        assert.ok(row.when.endsWith("viewItem == section"));
      assert.equal(inMenu(m, "commandPalette", name)[0].when, "false");
      const cmd = m.contributes.commands.find((c: any) => c.command === name);
      assert.equal(cmd.title, "Download for offline");
    }
  });
});
