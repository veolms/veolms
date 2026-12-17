import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";

import { build } from "esbuild";

import { makeManifest } from "./src/manifest.ts";

const flag = process.argv.indexOf("--flavour");
const name = flag > 0 ? process.argv[flag + 1] : undefined;
if (!name) throw new Error("Usage: build.ts --flavour <procodrr|veolms>");

const readJson = (path: string) => JSON.parse(readFileSync(path, "utf8"));
const flavour = readJson(`flavours/${name}.json`);
const out = `dist/${name}`;
// Everything except the editor's own `vscode` module goes in one file,
// including @veolms/contracts (and zod), so the extension has no node_modules.
// Both bundles are cjs, where `import.meta.url` does not exist: it becomes the bundle's own address.
const common = {
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node20",
  sourcemap: true,
  minify: process.argv.includes("--production"),
  banner: {
    js: 'const __importMetaUrl=require("url").pathToFileURL(__filename).href;',
  },
} as const;
Promise.all([
  build({
    ...common,
    entryPoints: ["src/extension.ts"],
    outfile: `${out}/extension.js`,
    external: ["vscode"],
    define: {
      __VEOLMS_FLAVOUR__: JSON.stringify(flavour),
      "import.meta.url": "__importMetaUrl",
    },
  }),
  // The learner's checks run in this file, in the learner's own node.
  build({
    ...common,
    entryPoints: ["../../packages/code-checker/src/harness.ts"],
    outfile: `${out}/check-harness.js`,
    define: { "import.meta.url": "__importMetaUrl" },
  }),
])
  .then(() => {
    writeFileSync(
      `${out}/package.json`,
      JSON.stringify(makeManifest(readJson("package.json"), flavour), null, 2) +
        "\n",
    );
    mkdirSync(`${out}/media`, { recursive: true });
    // The activity-bar icon is required; only the marketplace PNG may be absent.
    const icon = flavour.activityIcon ?? name;
    cpSync(`media/${icon}.svg`, `${out}/media/${icon}.svg`);
    // The panel tab's part tiles.
    cpSync("media/tiles", `${out}/media/tiles`, { recursive: true });
    // The harness finds these two next to itself.
    mkdirSync(`${out}/sandbox`, { recursive: true });
    cpSync(
      "../../packages/code-checker/src/sandbox/shared.js",
      `${out}/sandbox/shared.js`,
    );
    cpSync(
      "../../packages/code-checker/src/server-hook.cjs",
      `${out}/server-hook.cjs`,
    );
    for (const needed of [
      "check-harness.js",
      "sandbox/shared.js",
      "server-hook.cjs",
    ])
      if (!existsSync(`${out}/${needed}`))
        throw new Error(`The build is missing ${needed}`);
    try {
      cpSync(`media/${name}.png`, `${out}/media/${name}.png`);
    } catch {
      // A build may ship no PNG.
    }
  })
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
