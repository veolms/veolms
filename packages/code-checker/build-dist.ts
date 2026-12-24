import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";

import { build } from "esbuild";

// The Lambda build the cloud repo zips: dist/lambda/ holds everything the handler needs.
const out = "dist/lambda";
rmSync(out, { recursive: true, force: true });
mkdirSync(`${out}/sandbox`, { recursive: true });

await Promise.all([
  build({
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    entryPoints: ["src/lambda-handler.ts"],
    outfile: `${out}/index.mjs`,
  }),
  // The learner's checks run in this file; same recipe as apps/vscode-extension/build.ts.
  build({
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node22",
    entryPoints: ["src/harness.ts"],
    outfile: `${out}/check-harness.js`,
    banner: {
      js: 'const __importMetaUrl=require("url").pathToFileURL(__filename).href;',
    },
    define: { "import.meta.url": "__importMetaUrl" },
  }),
]);
// The harness finds these two next to itself.
cpSync("src/sandbox/shared.js", `${out}/sandbox/shared.js`);
cpSync("src/server-hook.cjs", `${out}/server-hook.cjs`);
// Without this, the package's "type": "module" would make check-harness.js ESM.
writeFileSync(`${out}/package.json`, '{ "type": "commonjs" }\n');
for (const needed of [
  "index.mjs",
  "check-harness.js",
  "sandbox/shared.js",
  "server-hook.cjs",
])
  if (!existsSync(`${out}/${needed}`))
    throw new Error(`The build is missing ${needed}`);
