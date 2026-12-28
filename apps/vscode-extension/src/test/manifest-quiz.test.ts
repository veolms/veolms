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
  it("declares quizPick and keeps it out of the Command Palette", () => {
    for (const [m, own] of [
      [pro, "procodrr"],
      [veo, "veolms"],
    ] as const) {
      const declared = m.contributes.commands.map((c: any) => c.command);
      const hidden = m.contributes.menus.commandPalette
        .filter((e: any) => e.when === "false")
        .map((e: any) => e.command);
      for (const name of ["quizPick"]) {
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

  it("Ctrl+Enter runs the quiz's code only inside a quiz", () => {
    for (const [m, own] of [
      [pro, "procodrr"],
      [veo, "veolms"],
    ] as const) {
      assert.ok(
        m.contributes.commands.some((c: any) => c.command === `${own}.quizRun`),
      );
      assert.ok(
        m.contributes.menus.commandPalette.some(
          (e: any) => e.command === `${own}.quizRun` && e.when === "false",
        ),
      );
      const keys: any[] = m.contributes.keybindings;
      const mine = keys.filter((k) => k.command === `${own}.quizRun`);
      assert.deepEqual(
        mine.map((k) => [k.key, k.mac, k.when]),
        [
          [
            "ctrl+enter",
            "cmd+enter",
            `${own}.inQuiz && resourceScheme == ${own}-quiz && editorTextFocus`,
          ],
        ],
      );
      assert.ok(
        keys.indexOf(mine[0]) >
          keys.findIndex((k) => k.command === `${own}.runCheck`),
      );
    }
  });

  it("the Lab view is on the right, and a quiz keeps its own panel tab, called Quiz", () => {
    for (const [m, own] of [
      [pro, "procodrr"],
      [veo, "veolms"],
    ] as const) {
      // VS Code labels a panel tab with its container's title and never with the view's, so the quiz needs a container of its own.
      assert.deepEqual(
        m.contributes.viewsContainers.panel.map((c: any) => c.title),
        ["Quiz"],
      );
      assert.deepEqual(
        m.contributes.viewsContainers.secondarySidebar.map((c: any) => [
          c.id,
          c.title,
        ]),
        [[`${own}-focus`, "Lab"]],
      );
      const [lab, room] = m.contributes.views[`${own}-focus`];
      assert.deepEqual(room, {
        id: `${own}.room`,
        name: "Making room",
        when: `${own}.makingRoom`,
      });
      assert.deepEqual(m.contributes.views[own][1], {
        id: `${own}.listRoom`,
        name: "Making room",
        when: `${own}.makingListRoom`,
      });
      const [quiz, ...more] = m.contributes.views[`${own}-quiz`];
      assert.equal(more.length, 0);
      assert.equal(quiz.id, `${own}.quizStrip`);
      assert.equal(quiz.name, "Quiz");
      assert.equal(quiz.when, `${own}.inQuiz`);
      assert.equal(lab.id, `${own}.strip`);
      assert.equal(lab.when, `!${own}.paused`);
    }
  });
});
