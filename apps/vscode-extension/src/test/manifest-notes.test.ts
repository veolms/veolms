import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import procodrr from "../../flavours/procodrr.json" with { type: "json" };
import veolms from "../../flavours/veolms.json" with { type: "json" };
import { makeManifest } from "../manifest.ts";

const base = JSON.parse(
  readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
);

describe("notes in the manifest", () => {
  it("declares openNotes under each build's own name and keeps it out of the Command Palette", () => {
    for (const [flavour, own] of [
      [procodrr, "procodrr"],
      [veolms, "veolms"],
    ] as const) {
      const m = makeManifest(base, flavour) as any;
      const declared = m.contributes.commands.map((c: any) => c.command);
      const hidden = m.contributes.menus.commandPalette
        .filter((e: any) => e.when === "false")
        .map((e: any) => e.command);
      assert.ok(declared.includes(`${own}.openNotes`), own);
      assert.ok(hidden.includes(`${own}.openNotes`), own);
    }
  });
});
