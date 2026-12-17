import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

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
build({
  entryPoints: ["src/extension.ts"],
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node20",
  outfile: `${out}/extension.js`,
  external: ["vscode"],
  sourcemap: true,
  minify: process.argv.includes("--production"),
  define: { __VEOLMS_FLAVOUR__: JSON.stringify(flavour) },
})
  .then(() => {
    writeFileSync(
      `${out}/package.json`,
      JSON.stringify(makeManifest(readJson("package.json"), flavour), null, 2) +
        "\n",
    );
    mkdirSync(`${out}/media`, { recursive: true });
    // The activity-bar icon is required; only the marketplace PNG may be absent.
    cpSync(`media/${name}.svg`, `${out}/media/${name}.svg`);
    // The panel tab's part tiles.
    cpSync("media/tiles", `${out}/media/tiles`, { recursive: true });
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
