import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { baseRoutesOf, buildFlowMap, modulesReached } from "./flow-map.mjs";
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

test("the walk goes on past a module to the modules that import it", () => {
  const importers = new Map([
    ["apps/api/src/lib/h.ts", new Set(["apps/api/src/modules/a/x.ts"])],
    ["apps/api/src/modules/a/x.ts", new Set(["apps/api/src/modules/b/y.ts"])],
  ]);
  assert.deepEqual(
    [...modulesReached(importers, "apps/api/src/lib/h.ts").modules].sort(),
    ["a", "b"],
  );
});

test("a flow owns the addresses its setup helpers call and addresses built from variables", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "flow-map-"));
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  };
  write(
    "apps/api/src/modules/enroll/enroll.routes.ts",
    'app.post("/enrollments/courses", h);',
  );
  write(
    "apps/api/src/modules/internal/claim.routes.ts",
    'app.post("/internal/claim", h);',
  );
  write(
    "apps/api/test/flows/setup/helper.ts",
    'export const go = (c) => c.post("/v1/enrollments/courses");',
  );
  write(
    "apps/api/test/flows/01-a.flow.test.ts",
    'import { go } from "./setup/helper.ts";\ngo(client);',
  );
  write(
    "apps/api/test/flows/02-b.flow.test.ts",
    'const route = "/internal/claim";\nclient.post(`/v1${route}`);',
  );
  const map = buildFlowMap(root);
  assert.deepEqual(map.get("enroll"), [
    "apps/api/test/flows/01-a.flow.test.ts",
  ]);
  assert.deepEqual(map.get("internal"), [
    "apps/api/test/flows/02-b.flow.test.ts",
  ]);
});

test("a flow owns the addresses of helpers it loads with await import() or a bare import", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "flow-map-"));
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  };
  write(
    "apps/api/src/modules/enroll/enroll.routes.ts",
    'app.post("/enrollments/courses", h);',
  );
  write(
    "apps/api/src/modules/auth/auth.routes.ts",
    'app.post("/auth/sign-up", h);',
  );
  write(
    "apps/api/test/flows/setup/flow-app.ts",
    'export const go = (c) => c.post("/v1/enrollments/courses");',
  );
  write(
    "apps/api/test/flows/setup/sign-up.ts",
    'client.post("/v1/auth/sign-up");',
  );
  write(
    "apps/api/test/flows/01-a.flow.test.ts",
    'const { go } = await import("./setup/flow-app.ts");\ngo(client);',
  );
  write(
    "apps/api/test/flows/02-b.flow.test.ts",
    'import "./setup/sign-up.ts";',
  );
  const map = buildFlowMap(root);
  assert.deepEqual(map.get("enroll"), [
    "apps/api/test/flows/01-a.flow.test.ts",
  ]);
  assert.deepEqual(map.get("auth"), ["apps/api/test/flows/02-b.flow.test.ts"]);
});

test("app-level use counts even when a module path reaches the same file first", () => {
  const importers = new Map([
    [
      "apps/api/src/lib/x.ts",
      new Set(["apps/api/src/modules/a/s.ts", "apps/api/src/plugins/z.ts"]),
    ],
    ["apps/api/src/modules/a/s.ts", new Set(["apps/api/src/lib/y.ts"])],
    ["apps/api/src/plugins/z.ts", new Set(["apps/api/src/lib/y.ts"])],
    ["apps/api/src/lib/y.ts", new Set(["apps/api/src/server.ts"])],
  ]);
  assert.equal(
    modulesReached(importers, "apps/api/src/lib/x.ts").appLevel,
    true,
  );
});

test("an address a route file had before the change still leads to the flows that call it", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "flow-map-"));
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  };
  // The change renamed /navigation/sidenav to /nav/sidenav; an unchanged flow still calls the old one.
  write(
    "apps/api/src/modules/navigation/navigation.routes.ts",
    'app.get("/nav/sidenav", handler);\n',
  );
  write(
    "apps/api/test/flows/47-guards.flow.test.ts",
    'await get("/v1/navigation/sidenav");\n',
  );
  assert.equal(buildFlowMap(root).get("navigation"), undefined);
  const withBase = buildFlowMap(root, [
    {
      module: "navigation",
      text: 'app.get("/navigation/sidenav", handler);\n',
    },
  ]);
  assert.deepEqual(withBase.get("navigation"), [
    "apps/api/test/flows/47-guards.flow.test.ts",
  ]);
});

test("base route text is read for changed and deleted route files only", () => {
  const asked = [];
  const readBase = (file) => {
    asked.push(file);
    return file.includes("gone") ? null : `text of ${file}`;
  };
  const routes = baseRoutesOf(
    [
      { path: "apps/api/src/modules/chat/chat.routes.ts", status: "M" },
      { path: "apps/api/src/modules/chat/admin/admin.routes.ts", status: "D" },
      { path: "apps/api/src/modules/quiz/quiz.routes.ts", status: "A" },
      { path: "apps/api/src/modules/quiz/gone.routes.ts", status: "M" },
      { path: "apps/api/src/modules/chat/chat.service.ts", status: "M" },
    ],
    readBase,
  );
  assert.deepEqual(routes, [
    {
      module: "chat",
      text: "text of apps/api/src/modules/chat/chat.routes.ts",
    },
    {
      module: "chat",
      text: "text of apps/api/src/modules/chat/admin/admin.routes.ts",
    },
  ]);
  assert.deepEqual(asked, [
    "apps/api/src/modules/chat/chat.routes.ts",
    "apps/api/src/modules/chat/admin/admin.routes.ts",
    "apps/api/src/modules/quiz/gone.routes.ts",
  ]);
});
