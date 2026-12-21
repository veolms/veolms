// "Who imports me" map, built with TypeScript's own import reader and resolver.
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { toRepoPath } from "./select.mjs";

const SOURCE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
const SKIP_DIRS = new Set([
  "node_modules",
  "dist",
  "build",
  ".turbo",
  "coverage",
]);
// apps/web/src is left out: web files lead to no unit test (AGENTS.md forbids frontend unit tests).
const DEFAULT_ROOTS = ["apps/api/src", "apps/api/test", "packages"];

function listSources(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) listSources(full, out);
    } else if (SOURCE.test(entry.name) && !entry.name.endsWith(".d.ts")) {
      out.push(full);
    }
  }
  return out;
}

export function buildImportMap(repoRoot, roots = DEFAULT_ROOTS) {
  const options = {
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    allowImportingTsExtensions: true,
    allowJs: true,
  };
  const cache = ts.createModuleResolutionCache(repoRoot, (s) => s, options);
  const root = path.resolve(repoRoot);
  const importers = new Map();

  for (const file of roots.flatMap((r) => listSources(path.join(root, r)))) {
    const from = toRepoPath(path.relative(root, file));
    const { importedFiles } = ts.preProcessFile(
      fs.readFileSync(file, "utf8"),
      true,
      true,
    );
    for (const { fileName } of importedFiles) {
      const resolved = ts.resolveModuleName(
        fileName,
        file,
        options,
        ts.sys,
        cache,
      ).resolvedModule;
      // isExternalLibraryImport is true for pnpm workspace links too, so the path check below decides.
      if (!resolved) continue;
      const target = path.relative(
        root,
        fs.realpathSync(resolved.resolvedFileName),
      );
      if (target.startsWith("..") || target.includes("node_modules")) continue;
      const key = toRepoPath(target);
      if (!importers.has(key)) importers.set(key, new Set());
      importers.get(key).add(from);
    }
  }
  return importers;
}

// Walks up from a changed file to every test that uses it, shortest chain first.
export const testsFor = (importers, isTest) => (changedFile) => {
  const parent = new Map([[changedFile, null]]);
  const queue = [changedFile];
  const hits = [];
  while (queue.length > 0) {
    const file = queue.shift();
    if (file !== changedFile && isTest(file)) {
      const chain = [];
      for (let f = file; f !== null; f = parent.get(f)) chain.unshift(f);
      hits.push({ test: file, chain });
    }
    for (const user of importers.get(file) ?? []) {
      if (parent.has(user)) continue;
      parent.set(user, file);
      queue.push(user);
    }
  }
  return hits.sort((a, b) => a.test.localeCompare(b.test));
};
