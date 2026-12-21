// Which flow tests cover which API module, worked out from the code on every run (no list to keep).
import fs from "node:fs";
import path from "node:path";

const MODULES = "apps/api/src/modules";
const FLOWS = "apps/api/test/flows";
const ROUTE_IN_MODULE = /["'`]\/([a-z][a-z0-9-]+)(?:\/|["'`])/g; // only read in *.routes.ts files
const ROUTE_IN_FLOW = /["'`]\/v1\/([a-z][a-z0-9-]+)/g;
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

// A flow belongs to a module when it calls an address the module defines, or imports the module.
// shortcut: address matching is by first path segment, so it over-includes, never under-includes.
export function buildFlowMap(repoRoot) {
  const owners = new Map();
  for (const name of fs.readdirSync(path.join(repoRoot, MODULES))) {
    for (const file of sources(path.join(repoRoot, MODULES, name)).filter((f) =>
      f.endsWith(".routes.ts"),
    )) {
      for (const [, segment] of fs
        .readFileSync(file, "utf8")
        .matchAll(ROUTE_IN_MODULE)) {
        if (!owners.has(segment)) owners.set(segment, new Set());
        owners.get(segment).add(name);
      }
    }
  }
  const flowMap = new Map();
  for (const name of fs
    .readdirSync(path.join(repoRoot, FLOWS))
    .filter((f) => f.endsWith(".flow.test.ts"))) {
    const text = fs.readFileSync(path.join(repoRoot, FLOWS, name), "utf8");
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

// Walks up the importers of a non-module file: which API modules use it, and whether
// app-level code (a file outside the modules with no importers of its own) uses it directly.
export function modulesReached(importers, file) {
  const modules = new Set();
  let apiReached = false;
  let appLevel = false;
  const seen = new Set([file]);
  const queue = [file];
  while (queue.length > 0) {
    const current = queue.shift();
    const moduleName = current.match(
      /^apps\/api\/src\/modules\/([^/]+)\//,
    )?.[1];
    if (current !== file && moduleName) {
      modules.add(moduleName);
      apiReached = true;
      continue;
    }
    const users = [...(importers.get(current) ?? [])].filter((u) => !isTest(u));
    if (current.startsWith("apps/api/") && !isTest(current)) {
      if (current !== file) apiReached = true;
      if (users.length === 0) appLevel = true;
    }
    for (const user of users) {
      if (seen.has(user)) continue;
      seen.add(user);
      queue.push(user);
    }
  }
  return { modules, apiReached, appLevel };
}
