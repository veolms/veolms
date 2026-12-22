import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { buildImportMap, testsFor } from "./import-map.mjs";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
const isTest = (p) => p.endsWith(".test.ts") || p.endsWith(".test.mjs");

const started = Date.now();
const importers = buildImportMap(repoRoot);
const buildMs = Date.now() - started;

// A loose limit: it catches a map that became many times slower, not a busy computer.
test("builds the map for the whole repo in under 20 seconds", () => {
  assert.ok(buildMs < 20000, `took ${buildMs} ms`);
  assert.ok(importers.size > 100);
});

test("resolves a workspace package to its real source file", () => {
  const users = [...(importers.get("packages/database/src/index.ts") ?? [])];
  assert.ok(
    users.some((p) => p.startsWith("apps/api/src/")),
    "an API file imports @veolms/database",
  );
});

test("finds a real unit test through a relative import", () => {
  const hits = testsFor(importers, isTest)("apps/api/src/lib/like-pattern.ts");
  assert.ok(
    hits.some((h) => h.test === "apps/api/src/lib/fuzzy-search.test.ts"),
  );
});

test("walks up an import cycle once and stops", () => {
  const map = new Map([
    ["a.ts", new Set(["b.ts", "t.test.ts"])],
    ["b.ts", new Set(["a.ts"])],
  ]);
  const hits = testsFor(map, isTest)("b.ts");
  assert.deepEqual(hits, [
    { test: "t.test.ts", chain: ["b.ts", "a.ts", "t.test.ts"] },
  ]);
});

test("plain JavaScript files and the API's test helpers are in the map", () => {
  assert.ok(
    importers.get("packages/web-core/src/service-worker/editor-cache.js")
      ?.size > 0,
  );
  const rbacUsers = [
    ...(importers.get("packages/database/src/seed/rbac.ts") ?? []),
  ];
  assert.ok(
    rbacUsers.some((f) => f.startsWith("apps/api/test/")),
    rbacUsers.join(", "),
  );
});

test("an import of a file that is gone still leads from the old path to the test", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "import-map-"));
  fs.mkdirSync(path.join(root, "src"));
  // like-pattern.ts was renamed or deleted in this change; the test still imports the old name.
  fs.writeFileSync(
    path.join(root, "src/like.test.ts"),
    [
      'import { like } from "./like-pattern.ts";',
      'import { plain } from "./plain";',
      'import { old } from "./old.js";',
      "",
    ].join("\n"),
  );
  const map = buildImportMap(root, ["src"]);
  const hits = (file) => testsFor(map, isTest)(file).map((h) => h.test);
  assert.deepEqual(hits("src/like-pattern.ts"), ["src/like.test.ts"]);
  assert.deepEqual(hits("src/plain.ts"), ["src/like.test.ts"]);
  assert.deepEqual(hits("src/old.ts"), ["src/like.test.ts"]);
});
