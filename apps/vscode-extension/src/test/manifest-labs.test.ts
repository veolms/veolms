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
    for (const name of [
      "setupCourse",
      "openLab",
      "runLab",
      "runTests",
      "runFile",
    ])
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
    for (const name of ["runLab", "runTests"]) {
      const [entry] = inMenu(pro, "view/item/context", `procodrr.${name}`);
      assert.ok(entry.when.includes("viewItem == lab"), name);
      assert.ok(entry.group.startsWith("inline"), name);
    }
  });

  it("keeps Run with Node hidden until something sets runnable", () => {
    for (const menu of ["editor/title", "commandPalette"]) {
      const [entry] = inMenu(pro, menu, "procodrr.runFile");
      assert.equal(entry.when, "procodrr.runnable");
    }
  });

  it("shows Check my answer in the editor title only inside a lab", () => {
    const [entry] = inMenu(pro, "editor/title", "procodrr.runTests");
    assert.equal(entry.when, "procodrr.inLab");
    assert.equal(entry.group, "navigation");
  });

  it("keeps the commands that need arguments out of the Command Palette", () => {
    const hidden = pro.contributes.menus.commandPalette
      .filter((e: any) => e.when === "false")
      .map((e: any) => e.command);
    for (const name of ["setupCourse", "openLab", "runLab", "runTests"])
      assert.ok(hidden.includes(`procodrr.${name}`), name);
  });
});
