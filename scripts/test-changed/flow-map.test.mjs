import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { buildFlowMap, modulesReached } from "./flow-map.mjs";
import { buildImportMap } from "./import-map.mjs";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
const flowMap = buildFlowMap(repoRoot);

test("a flow test belongs to the API module whose addresses it calls", () => {
  assert.ok(
    flowMap.get("chat").includes("apps/api/test/flows/10-chat.flow.test.ts"),
  );
  assert.ok(
    !flowMap
      .get("chat")
      .includes("apps/api/test/flows/04-learning-progress.flow.test.ts"),
  );
});

test("a helper outside the modules reaches the modules that use it", () => {
  const importers = new Map([
    [
      "apps/api/src/lib/h.ts",
      new Set(["apps/api/src/modules/chat/chat.service.ts"]),
    ],
    [
      "apps/api/src/modules/chat/chat.service.ts",
      new Set(["apps/api/src/app.ts"]),
    ],
  ]);
  const reached = modulesReached(importers, "apps/api/src/lib/h.ts");
  assert.deepEqual([...reached.modules], ["chat"]);
  assert.equal(reached.apiReached, true);
  assert.equal(reached.appLevel, false);
});

test("a helper used by app-level code directly is app-level", () => {
  const importers = new Map([
    ["apps/api/src/lib/h.ts", new Set(["apps/api/src/app.ts"])],
  ]);
  assert.equal(
    modulesReached(importers, "apps/api/src/lib/h.ts").appLevel,
    true,
  );
});

test("a package the API never imports reaches no API file", () => {
  const importers = buildImportMap(repoRoot);
  const reached = modulesReached(
    importers,
    "packages/video-player/src/index.ts",
  );
  assert.equal(reached.apiReached, false);
});
