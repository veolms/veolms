// Run: node --test apps/web/src/settings/appFont.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  APP_FONT_STORAGE_KEY,
  getAppFontBootstrapScript,
  getAppFontChoices,
} from "./appFont.ts";

const files = {
  system: [],
  inter: ["/inter.woff2"],
  poppins: ["/400.woff2", "/500.woff2", "/600.woff2", "/700.woff2"],
};

// Runs the head script as the page would, against a stand-in document.
function start(saved: string | null | Error) {
  const dataset: Record<string, string> = {};
  const preloads: string[] = [];
  const window = {
    localStorage: {
      getItem(key: string) {
        if (saved instanceof Error) throw saved;
        return key === APP_FONT_STORAGE_KEY ? saved : null;
      },
    },
  };
  const document = {
    documentElement: { dataset },
    createElement: () => ({ href: "" }),
    head: {
      appendChild: (link: { href: string }) => preloads.push(link.href),
    },
  };
  new Function("window", "document", getAppFontBootstrapScript(files))(
    window,
    document,
  );
  return { font: dataset.appFont, preloads };
}

await test("no choice, an unknown one or blocked storage changes nothing", () => {
  for (const saved of [
    null,
    "default",
    "comic",
    "toString",
    "atkinson",
    new Error("blocked"),
  ]) {
    assert.deepEqual(start(saved), { font: undefined, preloads: [] });
  }
});

await test("a saved font is set and its files are asked for", () => {
  assert.deepEqual(start("system"), { font: "system", preloads: [] });
  assert.deepEqual(start("inter"), { font: "inter", preloads: files.inter });
  assert.deepEqual(start("poppins"), {
    font: "poppins",
    preloads: files.poppins,
  });
});

await test("a font without files is not offered", () => {
  assert.deepEqual(
    getAppFontChoices(files).map(({ id }) => id),
    ["default", "system", "inter", "poppins"],
  );
});
