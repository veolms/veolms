// "Who imports me" map, built with TypeScript's own import reader and resolver.
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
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

  for (const file of roots.flatMap((r) => listSources(path.join(root, r)))) {
    const from = toRepoPath(path.relative(root, file));
    const link = (target) => {
      const key = toRepoPath(target);
      if (!importers.has(key)) importers.set(key, new Set());
      importers.get(key).add(from);
    };
    const { importedFiles } = ts.preProcessFile(
      fs.readFileSync(file, "utf8"),
      true,
      true,
    );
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
          for (const gone of gonePaths(file, wanted))
            link(path.relative(root, gone));
        continue;
      }
      // isExternalLibraryImport is true for pnpm workspace links too, so the path check below decides.
      const target = path.relative(
        root,
        fs.realpathSync(resolved.resolvedFileName),
      );
      if (target.startsWith("..") || target.includes("node_modules")) continue;
      link(target);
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
