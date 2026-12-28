// Run: node --test apps/web/scripts/check-group-has.test.mjs
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { it } from "node:test";
import { checkGroupHas } from "./check-group-has.mjs";

// As Tailwind writes them into the site's stylesheet.
const WIDE = [
  String.raw`.mr-19x:is(:where(.group\/lesson):has([data-x]) *){margin:1px}`,
  ".mr-19x:is(:where(.group):not(:has([data-x])) *){margin:1px}",
  ".mr-19x:is(:where(.group)[data-y]:has([data-x]) *){margin:1px}",
  ".mr-19x:is(:where(.peer):has([data-x])~*){margin:1px}",
];
const NARROW = [
  ":where([data-lesson-number]):has([data-x]) .a{margin:1px}",
  "[data-z] :is(:where(.group):has([data-x]) .a){margin:1px}",
  ".a:is(:where(.group):hover *):has([data-x]){margin:1px}",
].join("");

it("refuses each group-has form by name and lets the narrow ones through", async () => {
  const client = await mkdtemp(path.join(tmpdir(), "group-has-"));
  try {
    const file = path.join(client, "assets", "styles.css");
    await mkdir(path.dirname(file));
    await writeFile(file, NARROW);
    await checkGroupHas(client);
    for (const rule of WIDE) {
      await writeFile(file, NARROW + rule);
      await assert.rejects(checkGroupHas(client), /styles\.css: \.mr-19x/u);
    }
  } finally {
    await rm(client, { recursive: true, force: true });
  }
});
