import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";

import procodrr from "../../flavours/procodrr.json" with { type: "json" };
import veolms from "../../flavours/veolms.json" with { type: "json" };
import { makeManifest, walkthroughArt } from "../manifest.ts";

const file = (path: string) => new URL(`../../${path}`, import.meta.url);
const base = JSON.parse(readFileSync(file("package.json"), "utf8"));
const pro = makeManifest(base, procodrr) as any;
const veo = makeManifest(base, veolms) as any;
const stepsOf = (m: any): any[] => m.contributes.walkthroughs[0].steps;

describe("the Get started page", () => {
  it("has four steps that tick themselves", () => {
    assert.equal(pro.contributes.walkthroughs.length, 1);
    const [w] = pro.contributes.walkthroughs;
    assert.equal(w.id, "procodrr.start");
    assert.equal(w.title, "Get started with ProCodrr");
    assert.equal(w.description, "Pass your first lab in a few minutes.");
    assert.deepEqual(
      w.steps.map((s: any) => [s.title, s.completionEvents[0]]),
      [
        ["Sign in", "onContext:procodrr.signedIn"],
        ["Make your practice folder", "onContext:procodrr.folderReady"],
        ["Check that Node.js is ready", "onContext:procodrr.nodeReady"],
        ["Pass your first lab", "onContext:procodrr.passedLab"],
      ],
    );
    assert.equal(veo.contributes.walkthroughs[0].id, "veolms.start");
    assert.equal(
      veo.contributes.walkthroughs[0].title,
      "Get started with VeoLMS",
    );
  });

  it("says each step in the learner's words, with its buttons", () => {
    assert.deepEqual(
      stepsOf(pro).map((s) => s.description),
      [
        "Use the same account as on procodrr.com. Your browser opens, then brings you back here.\n[Sign in to ProCodrr](command:procodrr.signIn)",
        "Your labs are saved here. VS Code will ask if you trust the folder. It is your own, so choose Yes.\n[Make it for me](command:procodrr.makeFolder)",
        "Most labs run without it, with the copy inside VS Code. You need your own to use the node and npm commands.\n[Check now](command:procodrr.checkNode)\n[Download Node.js](https://nodejs.org)",
        "Write a few lines, press Run & check, and see what passed.\n[Open my first lab](command:procodrr.continue)",
      ],
    );
    assert.equal(
      stepsOf(veo)[0].description,
      "Use the same account as on the website. Your browser opens, then brings you back here.\n[Sign in to VeoLMS](command:veolms.signIn)",
    );
  });

  it("points every button at a command the build has", () => {
    for (const m of [pro, veo]) {
      const declared = m.contributes.commands.map((c: any) => c.command);
      const used = stepsOf(m).flatMap((s) =>
        [...s.description.matchAll(/command:([\w.]+)/g)].map((x) => x[1]),
      );
      assert.equal(used.length, 4);
      for (const command of used)
        assert.ok(declared.includes(command), command);
    }
  });

  it("sets every context a step waits for", () => {
    // signedIn is set where the labs list is told who is signed in.
    const code = ["src/extension.ts", "src/labs-bar-view.ts"]
      .map((path) => readFileSync(file(path), "utf8"))
      .join("");
    for (const step of stepsOf(veo)) {
      const key = step.completionEvents[0].replace("onContext:veolms.", "");
      assert.match(
        code,
        new RegExp(`"setContext",\\s*id\\("${key}"\\)`),
        `${key} is never set`,
      );
    }
  });

  it("draws each step in the theme's colours, with words for who cannot see it", () => {
    for (const m of [pro, veo])
      for (const { title, media } of stepsOf(m)) {
        // Only the svg form is inlined, so only it gets the theme's colours.
        assert.equal(media.image, undefined, title);
        assert.ok(media.altText, title);
        assert.ok(existsSync(file(media.svg)), `${media.svg} is missing`);
        // VS Code blocks both in a walkthrough picture.
        assert.doesNotMatch(
          readFileSync(file(media.svg), "utf8"),
          /<style|\sstyle=/,
          media.svg,
        );
      }
  });

  it("puts each build's own logo in the pictures", () => {
    for (const { media } of stepsOf(pro)) {
      const svg = readFileSync(file(media.svg), "utf8");
      const ours = walkthroughArt(svg, "procodrr");
      assert.equal(ours, svg);
      assert.match(ours, /#459BD5/, media.svg);
      assert.match(ours, /#795CED/, media.svg);
      const plain = walkthroughArt(svg, "veolms");
      assert.doesNotMatch(plain, /#[0-9a-f]{6}|currentColor/i, media.svg);
      assert.match(plain, /M4 5l8 14 8-14/, media.svg);
      // VS Code styles every svg on the page as the whole picture, so a logo
      // in an <svg> of its own is blown up and thrown out of its place.
      for (const art of [ours, plain])
        for (const tag of [/<svg/g, /<\/svg>/g])
          assert.equal(art.match(tag)!.length, 1, media.svg);
      assert.doesNotMatch(plain, /M13\.778/, media.svg);
    }
  });
});
