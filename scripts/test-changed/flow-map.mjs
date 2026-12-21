// Which flow tests cover which API module, worked out from the code on every run (no list to keep).
import fs from "node:fs";
import path from "node:path";

const MODULES = "apps/api/src/modules";
const FLOWS = "apps/api/test/flows";
const ROUTE_IN_MODULE = /["'`]\/([a-z][a-z0-9-]+)(?:\/|["'`])/g; // only read in *.routes.ts files
// Any quoted address, with or without /v1: flows also build addresses like `/v1${route}`.
const ROUTE_IN_FLOW = /["'`]\/(?:v1\/)?([a-z][a-z0-9-]+)/g;
// `from "./x"`, `await import("./x")` and a bare `import "./x"`.
const RELATIVE_IMPORT =
  /(?:from\s+|import\s*\(\s*|import\s+)["'](\.{1,2}\/[^"']+)["']/g;
const MODULE_IMPORT = /src\/modules\/([a-z0-9-]+)\//g;

const sources = (dir, out = []) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) sources(full, out);
    else if (entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts"))
      out.push(full);
  }
  return out;
};

// A flow's text plus the text of the test helpers it imports (setup files call addresses too).
function withHelpers(file, repoRoot, seen = new Set()) {
  seen.add(file);
  const text = fs.readFileSync(file, "utf8");
  const helpers = [...text.matchAll(RELATIVE_IMPORT)]
    .map((m) => path.resolve(path.dirname(file), m[1]))
    .filter(
      (f) =>
        !seen.has(f) &&
        f.startsWith(path.join(repoRoot, "apps/api/test")) &&
        fs.existsSync(f),
    );
  return [
    text,
    ...helpers.map((f) => (seen.has(f) ? "" : withHelpers(f, repoRoot, seen))),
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
  for (const name of fs.readdirSync(path.join(repoRoot, MODULES))) {
    for (const file of sources(path.join(repoRoot, MODULES, name)).filter((f) =>
      f.endsWith(".routes.ts"),
    ))
      own(name, fs.readFileSync(file, "utf8"));
  }
  for (const { module, text } of baseRoutes) own(module, text);
  const flowMap = new Map();
  for (const name of fs
    .readdirSync(path.join(repoRoot, FLOWS))
    .filter((f) => f.endsWith(".flow.test.ts"))) {
    const text = withHelpers(path.join(repoRoot, FLOWS, name), repoRoot);
    const modules = new Set([...text.matchAll(MODULE_IMPORT)].map((m) => m[1]));
    for (const [, segment] of text.matchAll(ROUTE_IN_FLOW))
      owners.get(segment)?.forEach((m) => modules.add(m));
    for (const m of modules) {
      if (!flowMap.has(m)) flowMap.set(m, []);
      flowMap.get(m).push(`${FLOWS}/${name}`);
    }
  }
  for (const list of flowMap.values()) list.sort();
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
  while (queue.length > 0) {
    const { current, viaModule } = queue.shift();
    const moduleName = current.match(
      /^apps\/api\/src\/modules\/([^/]+)\//,
    )?.[1];
    if (moduleName) modules.add(moduleName);
    const users = [...(importers.get(current) ?? [])].filter((u) => !isTest(u));
    if (current.startsWith("apps/api/") && !isTest(current)) {
      if (current !== file || moduleName) apiReached = true;
      if (users.length === 0 && !moduleName && !viaModule) appLevel = true;
    }
    const next = viaModule || Boolean(moduleName);
    for (const user of users) {
      if (seen.has(`${user}|${next}`)) continue;
      seen.add(`${user}|${next}`);
      queue.push({ current: user, viaModule: next });
    }
  }
  return { modules, apiReached, appLevel };
}
