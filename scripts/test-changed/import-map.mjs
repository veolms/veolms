// "Who imports me" map, built with TypeScript's own import reader and resolver.
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describeFsError } from "./state.mjs";
import { toRepoPath } from "./select.mjs";

const SOURCE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
// Relative, "@/" (the web app's short path) and our own packages. Looking up outside libraries
// takes most of the time and never leads to a test.
const OURS = /^(\.|@\/|@veolms\/)/;
const SKIP_DIRS = new Set([
  "node_modules",
  "dist",
  "build",
  ".turbo",
  "coverage",
]);
const DEFAULT_ROOTS = [
  "apps/api/src",
  "apps/api/test",
  "apps/vscode-extension/src",
  "apps/web/src",
  "packages",
];

const byText = (left, right) => (left < right ? -1 : left > right ? 1 : 0);

function* walkSources(dir) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    if (error?.code === "ENOENT") return;
    throw describeFsError("read source directory", dir, error);
  }
  entries.sort((left, right) => byText(left.name, right.name));
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) yield* walkSources(full);
    } else if (SOURCE.test(entry.name) && !entry.name.endsWith(".d.ts")) {
      yield full;
    }
  }
}

// The paths a relative import that no longer resolves could have meant. The file was deleted or
// renamed in this change, and its old path must still lead to the tests that import it.
function gonePaths(fromFile, specifier) {
  const target = path.resolve(path.dirname(fromFile), specifier);
  const bare = target.replace(/\.[cm]?js$/, ""); // "./x.js" can stand for x.ts
  return SOURCE.test(target) && bare === target
    ? [target]
    : [target, `${bare}.ts`, `${bare}.tsx`, path.join(bare, "index.ts")];
}

export function buildImportMap(repoRoot, roots = DEFAULT_ROOTS) {
  const options = {
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    allowImportingTsExtensions: true,
    allowJs: true,
    jsx: ts.JsxEmit.Preserve,
    paths: { "@/*": [`${toRepoPath(path.resolve(repoRoot))}/apps/web/src/*`] }, // as in apps/web/tsconfig.json
  };
  const cache = ts.createModuleResolutionCache(repoRoot, (s) => s, options);
  const root = path.resolve(repoRoot);
  const importers = new Map();
  const realpathCache = new Map();
  const realpath = (file) => {
    if (realpathCache.has(file)) return realpathCache.get(file);
    let resolved = file;
    try {
      resolved = fs.realpathSync(file);
    } catch {
      // The resolver just returned this path; fall back to it if it vanished.
    }
    realpathCache.set(file, resolved);
    return resolved;
  };

  for (const r of roots) {
    for (const file of walkSources(path.join(root, r))) {
      const from = toRepoPath(path.relative(root, file));
      const link = (target) => {
        const key = toRepoPath(target);
        if (!importers.has(key)) importers.set(key, new Set());
        importers.get(key).add(from);
      };
      let text;
      try {
        text = fs.readFileSync(file, "utf8");
      } catch (error) {
        throw describeFsError("read source file", file, error);
      }
      const { importedFiles } = ts.preProcessFile(text, true, true);
      for (const { fileName } of importedFiles) {
        if (!OURS.test(fileName)) continue;
        const resolved = ts.resolveModuleName(
          fileName,
          file,
          options,
          ts.sys,
          cache,
        ).resolvedModule;
        if (!resolved) {
          const wanted = fileName.startsWith("@/")
            ? path.join(root, "apps/web/src", fileName.slice(2))
            : fileName;
          if (wanted !== fileName || fileName.startsWith("."))
            for (const gone of gonePaths(file, wanted)) {
              const target = toRepoPath(path.relative(root, gone));
              if (
                target !== ".." &&
                !target.startsWith("../") &&
                !path.isAbsolute(target)
              )
                link(target);
            }
          continue;
        }
        // isExternalLibraryImport is true for pnpm workspace links too, so the path check below decides.
        const target = path.relative(root, realpath(resolved.resolvedFileName));
        if (target.startsWith("..") || target.includes("node_modules"))
          continue;
        link(target);
      }
    }
  }
  return importers;
}

// Walks up from a changed file to every test that uses it, shortest chain first.
export const testsFor = (importers, isTest) => (changedFile) => {
  const parent = new Map([[changedFile, null]]);
  const queue = [changedFile];
  let head = 0;
  const hits = [];
  while (head < queue.length) {
    const file = queue[head++];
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
  return hits.sort((a, b) => byText(a.test, b.test));
};
