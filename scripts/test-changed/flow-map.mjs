// Which flow tests cover which API module, worked out from the code on every run (no list to keep).
import fs from "node:fs";
import path from "node:path";
import { describeFsError } from "./state.mjs";

const MODULES = "apps/api/src/modules";
const FLOWS = "apps/api/test/flows";
const ROUTE_IN_MODULE = /["'`]\/([a-z][a-z0-9-]+)(?:\/|["'`])/g; // only read in *.routes.ts files
// Any quoted address, with or without /v1: flows also build addresses like `/v1${route}`.
const ROUTE_IN_FLOW = /["'`]\/(?:v1\/)?([a-z][a-z0-9-]+)/g;
// `from "./x"`, `await import("./x")` and a bare `import "./x"`.
const RELATIVE_IMPORT =
  /(?:from\s+|import\s*\(\s*|import\s+)["'](\.{1,2}\/[^"']+)["']/g;
const MODULE_IMPORT = /src\/modules\/([a-z0-9-]+)\//g;

const byText = (left, right) => (left < right ? -1 : left > right ? 1 : 0);

const sources = (dir, out = []) => {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    throw describeFsError("read directory", dir, error);
  }
  entries.sort((left, right) => byText(left.name, right.name));
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) sources(full, out);
    else if (entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts"))
      out.push(full);
  }
  return out;
};

const readText = (file) => {
  try {
    return fs.readFileSync(file, "utf8");
  } catch (error) {
    throw describeFsError("read source file", file, error);
  }
};

// A flow's text plus the text of the test helpers it imports (setup files call addresses too).
// Helper texts are shared across flows through a cache so each file is read once per map build.
function withHelpers(file, repoRoot, seen = new Set(), textCache = new Map()) {
  seen.add(file);
  let text = textCache.get(file);
  if (text === undefined) {
    text = readText(file);
    textCache.set(file, text);
  }
  const helpers = [...text.matchAll(RELATIVE_IMPORT)]
    .map((m) => path.resolve(path.dirname(file), m[1]))
    .filter(
      (f) =>
        !seen.has(f) &&
        f.startsWith(`${path.join(repoRoot, "apps/api/test")}${path.sep}`) &&
        fs.existsSync(f),
    );
  return [
    text,
    ...helpers.map((f) =>
      seen.has(f) ? "" : withHelpers(f, repoRoot, seen, textCache),
    ),
  ].join("\n");
}

const ROUTE_FILE = /^apps\/api\/src\/modules\/([^/]+)\/.*\.routes\.ts$/;

// The text each changed or deleted route file had at the base, as { module, text }.
export const baseRoutesOf = (changed, readBase) =>
  changed.flatMap(({ path: file, status }) => {
    const module = status !== "A" && file.match(ROUTE_FILE)?.[1];
    const text = module ? readBase(file) : null;
    return text === null ? [] : [{ module, text }];
  });

// A flow belongs to a module when it calls an address the module defines, or imports the module.
// baseRoutes adds the addresses a route file had before the change: a flow that still calls a
// renamed or removed address is the one that catches the break.
// shortcut: address matching is by first path segment, so it over-includes, never under-includes.
export function buildFlowMap(repoRoot, baseRoutes = []) {
  const owners = new Map();
  const own = (name, text) => {
    for (const [, segment] of text.matchAll(ROUTE_IN_MODULE)) {
      if (!owners.has(segment)) owners.set(segment, new Set());
      owners.get(segment).add(name);
    }
  };
  let moduleNames;
  try {
    moduleNames = fs.readdirSync(path.join(repoRoot, MODULES));
  } catch (error) {
    throw describeFsError(
      "read API modules directory",
      path.join(repoRoot, MODULES),
      error,
    );
  }
  moduleNames.sort(byText);
  for (const name of moduleNames) {
    for (const file of sources(path.join(repoRoot, MODULES, name)).filter((f) =>
      f.endsWith(".routes.ts"),
    ))
      own(name, readText(file));
  }
  for (const { module, text } of baseRoutes) own(module, text);
  const flowMap = new Map();
  let flowFiles;
  try {
    flowFiles = fs.readdirSync(path.join(repoRoot, FLOWS));
  } catch (error) {
    throw describeFsError(
      "read flow tests directory",
      path.join(repoRoot, FLOWS),
      error,
    );
  }
  flowFiles.sort(byText);
  const textCache = new Map();
  for (const name of flowFiles.filter((f) => f.endsWith(".flow.test.ts"))) {
    const text = withHelpers(
      path.join(repoRoot, FLOWS, name),
      repoRoot,
      new Set(),
      textCache,
    );
    const modules = new Set([...text.matchAll(MODULE_IMPORT)].map((m) => m[1]));
    for (const [, segment] of text.matchAll(ROUTE_IN_FLOW))
      owners.get(segment)?.forEach((m) => modules.add(m));
    for (const m of modules) {
      if (!flowMap.has(m)) flowMap.set(m, []);
      flowMap.get(m).push(`${FLOWS}/${name}`);
    }
  }
  for (const list of flowMap.values()) list.sort(byText);
  for (const list of flowMap.values()) {
    const unique = [...new Set(list)];
    list.length = 0;
    list.push(...unique);
  }
  return flowMap;
}

const isTest = (f) => /\.(test|spec)\.[cm]?[jt]sx?$/.test(f);

// Walks up the importers of a file: every API module whose code uses it, even through other
// modules, and whether app-level code (an API file outside the modules that nothing imports)
// uses it without going through a module first. Wiring reached through a module (the list
// of all services, app.ts) does not count: it would make every change run every flow.
export function modulesReached(importers, file) {
  const modules = new Set();
  let apiReached = false;
  let appLevel = false;
  // A file is walked once per way of reaching it: through a module, or not.
  const seen = new Set([`${file}|false`]);
  const queue = [{ current: file, viaModule: false }];
  let head = 0;
  while (head < queue.length) {
    const { current, viaModule } = queue[head++];
    const moduleName = current.match(
      /^apps\/api\/src\/modules\/([^/]+)\//,
    )?.[1];
    if (moduleName) modules.add(moduleName);
    let users = [];
    for (const user of importers.get(current) ?? []) {
      if (!isTest(user)) users.push(user);
    }
    if (current.startsWith("apps/api/") && !isTest(current)) {
      if (current !== file || moduleName) apiReached = true;
      if (users.length === 0 && !moduleName && !viaModule) appLevel = true;
    }
    const next = viaModule || Boolean(moduleName);
    for (const user of users) {
      const key = `${user}|${next}`;
      if (seen.has(key)) continue;
      seen.add(key);
      queue.push({ current: user, viaModule: next });
    }
  }
  return { modules, apiReached, appLevel };
}
