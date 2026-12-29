import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";

import procodrr from "../../flavours/procodrr.json" with { type: "json" };
import veolms from "../../flavours/veolms.json" with { type: "json" };
import { makeManifest } from "../manifest.ts";

const read = (path: string) =>
  readFileSync(new URL(path, import.meta.url), "utf8");
const base = JSON.parse(read("../../package.json"));
const pro = makeManifest(base, procodrr) as any;
const veo = makeManifest(base, veolms) as any;

const ids = (source: string, pattern: RegExp) =>
  [...source.matchAll(pattern)].map((m) => m[1]!);
const registered = ids(
  read("../extension.ts"),
  /registerCommand\(\s*id\("([^"]+)"\)/g,
);
const commandsOf = (m: any): string[] =>
  m.contributes.commands.map((c: { command: string }) => c.command);

describe("per-build manifests", () => {
  it("keeps each build's IDs under its own prefix", () => {
    for (const [m, own, other] of [
      [pro, "procodrr", "veolms"],
      [veo, "veolms", "procodrr"],
    ] as const) {
      const text = JSON.stringify(m.contributes);
      assert.ok(!text.includes(other), `${own} build mentions ${other}`);
      for (const c of commandsOf(m)) assert.ok(c.startsWith(`${own}.`), c);
      for (const v of Object.values(m.contributes.views) as any[][])
        for (const view of v) assert.ok(view.id.startsWith(`${own}.`), view.id);
      assert.equal(m.contributes.viewsContainers.activitybar[0].id, own);
    }
  });

  it("gives the ProCodrr build a fixed site and no site commands", () => {
    const text = JSON.stringify(pro);
    assert.ok(!text.includes("procodrr.addSite"));
    assert.ok(!text.includes("procodrr.switchSite"));
    assert.equal(pro.name, "procodrr");
    assert.equal(pro.publisher, "procodrr");
    assert.equal(pro.displayName, "ProCodrr");
    assert.equal(pro.icon, "media/procodrr.png");
    assert.equal(
      pro.contributes.viewsContainers.activitybar[0].title,
      "ProCodrr",
    );
    assert.ok(
      pro.contributes.commands.every(
        (c: { category: string }) => c.category === "ProCodrr",
      ),
    );
  });

  it("keeps every command in the VeoLMS build", () => {
    assert.deepEqual(commandsOf(veo), commandsOf(base));
    const title = veo.contributes.menus["view/title"].map(
      (m: { command: string }) => m.command,
    );
    assert.ok(title.includes("veolms.addSite"));
    assert.ok(title.includes("veolms.switchSite"));
    assert.equal(veo.icon, undefined);
  });

  it("holds the fields both builds need", () => {
    for (const m of [pro, veo]) {
      assert.ok(m.activationEvents.includes("onUri"));
      assert.equal(m.main, "./extension.js");
      assert.equal(m.scripts, undefined);
      assert.equal(m.devDependencies, undefined);
      assert.equal(m.private, undefined);
    }
  });
});

describe("package.json against the code", () => {
  it("declares every command the code registers", () => {
    assert.ok(registered.length > 0);
    const declared = commandsOf(veo);
    for (const x of registered)
      assert.ok(
        declared.includes(`veolms.${x}`),
        `${x} is registered but not in contributes.commands`,
      );
  });

  it("registers every command the labs list points a press at", () => {
    const views = Object.values(base.contributes.views as any)
      .flat()
      .map((v: any) => v.id.slice("veolms.".length));
    // The contexts it sets are not commands.
    const code = read("../labs-bar-view.ts").replace(
      /"setContext",\s*id\("\w+"\)/g,
      "",
    );
    const all = ids(code, /id\("([A-Za-z]+)"\)/g).filter(
      (x) => !views.includes(x),
    );
    // Names ending in Icon are theme colours, not commands.
    const used = all.filter((x) => !x.endsWith("Icon"));
    assert.ok(used.length > 0);
    const colours = (veo.contributes.colors ?? []).map(
      (c: { id: string }) => c.id,
    );
    for (const x of all.filter((n) => n.endsWith("Icon")))
      assert.ok(colours.includes(`veolms.${x}`), `${x} colour is not declared`);
    for (const x of used)
      assert.ok(
        registered.includes(x),
        `${x} is used by the list but never registered`,
      );
  });

  it("keeps commands that only the list calls out of the Command Palette", () => {
    for (const m of [pro, veo]) {
      const hidden = m.contributes.menus.commandPalette
        .filter((e: { when: string }) => e.when === "false")
        .map((e: { command: string }) => e.command);
      assert.ok(hidden.includes(`${m.name}.open`));
    }
  });

  it("hides from the Command Palette, while paused, what it does not register then", () => {
    const list = /\.\.\.\[([^\]]*)\]\.map\(\s*\(name\) =>/.exec(
      read("../extension.ts"),
    )![1]!;
    const held = ids(list, /"([^"]+)"/g);
    assert.ok(held.includes("checkNode"));
    for (const m of [pro, veo])
      for (const command of commandsOf(m)) {
        if (held.includes(command.slice(m.name.length + 1))) continue;
        const entry = m.contributes.menus.commandPalette.find(
          (e: { command: string }) => e.command === command,
        );
        assert.ok(
          entry?.when === "false" ||
            entry?.when.split(" && ").includes(`!${m.name}.paused`),
          `${command} is listed while paused, and running it says "not found"`,
        );
      }
  });

  it("leaves no bare veolms.* command string in the code", () => {
    for (const f of [
      "../extension.ts",
      "../tree-model.ts",
      "../labs-bar-view.ts",
      "../panel-view.ts",
    ])
      assert.ok(!/"veolms\./.test(read(f)), f);
  });
});

describe("display name", () => {
  it("leaves no quoted VeoLMS text in the code", () => {
    const srcDir = new URL("../", import.meta.url);
    for (const f of readdirSync(srcDir).filter(
      (n) => n.endsWith(".ts") && n !== "flavour.ts",
    )) {
      const code = read(`../${f}`)
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\/\/.*$/gm, "");
      assert.ok(!/["'`][^"'`\n]*VeoLMS[^"'`\n]*["'`]/.test(code), f);
    }
  });
});

describe("icons", () => {
  it("shows each build's own logo in the side bar and the panels", () => {
    for (const c of ["activitybar", "panel", "secondarySidebar"] as const) {
      // The Lab (right) and Quiz (panel) containers wear the logo too.
      for (const box of pro.contributes.viewsContainers[c])
        assert.equal(box.icon, "media/procodrr.svg");
      for (const box of veo.contributes.viewsContainers[c])
        assert.equal(box.icon, "media/veolms.svg");
    }
    const svg = read("../../media/procodrr.svg");
    assert.ok(svg.includes('viewBox="-21.9 23.2 156 132"'));
    assert.ok(svg.includes("currentColor"));
  });

  it("names each build's logo as an icon, from a font in the repo", () => {
    assert.deepEqual(pro.contributes.icons["procodrr-logo"].default, {
      fontPath: "media/procodrr-icons.woff",
      fontCharacter: "\\E001",
    });
    assert.equal(
      veo.contributes.icons["veolms-logo"].default.fontPath,
      "media/veolms-icons.woff",
    );
    for (const m of [pro, veo])
      for (const i of Object.values<any>(m.contributes.icons))
        assert.ok(
          existsSync(new URL(`../../${i.default.fontPath}`, import.meta.url)),
          `${m.name}: ${i.default.fontPath} is missing`,
        );
    assert.ok(!JSON.stringify(pro.contributes).includes("VeoLMS"));
  });

  it("ships every icon a manifest names", () => {
    for (const m of [pro, veo]) {
      const paths = [
        m.contributes.viewsContainers.activitybar[0].icon,
        ...m.contributes.viewsContainers.panel.map((c: any) => c.icon),
        ...m.contributes.viewsContainers.secondarySidebar.map(
          (c: any) => c.icon,
        ),
        ...(m.icon ? [m.icon] : []),
      ];
      for (const path of paths)
        assert.ok(
          existsSync(new URL(`../../${path}`, import.meta.url)),
          `${m.name}: ${path} is missing`,
        );
    }
  });
});

describe("the side panel before the courses", () => {
  it("is a page of its own, which also greets and says why a folder is paused", () => {
    assert.equal(pro.capabilities.untrustedWorkspaces.supported, "limited");
    assert.equal(
      pro.capabilities.untrustedWorkspaces.description,
      "ProCodrr starts when you trust the folder.",
    );
    // The words are on the page itself (labs-bar-html.test.ts).
    assert.equal(pro.contributes.viewsWelcome, undefined);
    assert.deepEqual(pro.contributes.views.procodrr, [
      { id: "procodrr.courses", name: "My labs", type: "webview" },
      // On screen only while the bar is widened (lab-width.test.ts).
      {
        id: "procodrr.listRoom",
        name: "Making room",
        when: "procodrr.makingListRoom",
      },
    ]);
  });

  it("calls the list My labs, also in the command that shows it", () => {
    const show = pro.contributes.commands.find(
      (c: any) => c.command === "procodrr.showView",
    );
    assert.equal(show.title, "Show my labs");
    assert.equal(pro.version, "0.2.3");
  });

  it("takes the title buttons away while paused", () => {
    for (const m of [pro, veo])
      for (const entry of m.contributes.menus["view/title"])
        assert.ok(entry.when.endsWith(`&& !${m.name}.paused`), entry.command);
  });
});
