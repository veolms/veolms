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

describe("quiz in the manifest", () => {
  it("declares openQuiz and quizPick and keeps both out of the Command Palette", () => {
    for (const [m, own] of [
      [pro, "procodrr"],
      [veo, "veolms"],
    ] as const) {
      const declared = m.contributes.commands.map((c: any) => c.command);
      const hidden = m.contributes.menus.commandPalette
        .filter((e: any) => e.when === "false")
        .map((e: any) => e.command);
      for (const name of ["openQuiz", "quizPick"]) {
        assert.ok(declared.includes(`${own}.${name}`), name);
        assert.ok(hidden.includes(`${own}.${name}`), name);
      }
    }
  });

  it("keys 1 to 4 pick answers 0 to 3, only in a quiz question's editor", () => {
    for (const [m, own] of [
      [pro, "procodrr"],
      [veo, "veolms"],
    ] as const) {
      const keys = m.contributes.keybindings.filter(
        (k: any) => k.command === `${own}.quizPick`,
      );
      assert.deepEqual(
        keys.map((k: any) => [k.key, k.args]),
        [
          ["1", 0],
          ["2", 1],
          ["3", 2],
          ["4", 3],
        ],
      );
      // editorTextFocus keeps the keys out of Find, Quick Open and the strip, where a digit is typed or already handled.
      for (const k of keys)
        assert.equal(
          k.when,
          `${own}.inQuiz && resourceScheme == ${own}-quiz && editorTextFocus`,
        );
    }
  });

  it("shows the strip while a quiz is open", () => {
    const [view] = pro.contributes.views["procodrr-focus"];
    assert.ok(view.when.split(" || ").includes("procodrr.inQuiz"));
  });
});
