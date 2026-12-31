import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

const repoRoot = path.resolve(import.meta.dirname, "../..");
const folder = "apps/web/tests/journeys";
const { areas, sharedWeb } = JSON.parse(
  fs.readFileSync(path.join(import.meta.dirname, "rules.json"), "utf8"),
);

test("every browser test is in a rule, so a change can pick it", () => {
  const inRules = new Set(areas.flatMap((area) => area.journeys));
  const specs = fs
    .readdirSync(path.join(repoRoot, folder))
    .filter((name) => name.endsWith(".spec.ts"))
    .map((name) => `${folder}/${name}`);
  assert.deepEqual(
    specs.filter((spec) => !inRules.has(spec)),
    [],
    "add these to an area in scripts/test-changed/rules.json",
  );
  assert.deepEqual(
    [...inRules].filter((spec) => !specs.includes(spec)),
    [],
    "rules.json names tests that are gone",
  );
});

test("the short set for web files without a rule names tests that exist", () => {
  assert.ok(sharedWeb.length > 0);
  for (const spec of sharedWeb)
    assert.ok(fs.existsSync(path.join(repoRoot, spec)), spec);
});
