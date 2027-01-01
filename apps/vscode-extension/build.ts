import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";

import { build, type BuildOptions, type Plugin } from "esbuild";

import { makeManifest, walkthroughArt } from "./src/manifest.ts";

const flag = process.argv.indexOf("--flavour");
const name = flag > 0 ? process.argv[flag + 1] : undefined;
if (!name) throw new Error("Usage: build.ts --flavour <procodrr|veolms>");

const readJson = (path: string) => JSON.parse(readFileSync(path, "utf8"));
const flavour = readJson(`flavours/${name}.json`);
const production = process.argv.includes("--production");
// The store's package has a folder of its own, made fresh: nothing left from an earlier build ships.
const out = production ? `dist/store/${name}` : `dist/${name}`;
if (production) rmSync(out, { recursive: true, force: true });
// zod's `z` carries its error words in some sixty languages, a third of extension.js; only English is used.
const englishOnly: Plugin = {
  name: "zod-english-only",
  setup({ onLoad }) {
    onLoad(
      { filter: /[\\/]zod[\\/]v4[\\/]locales[\\/]index\.js$/ },
      (args) => ({
        contents: 'export { default as en } from "./en.js";',
        resolveDir: dirname(args.path),
      }),
    );
  },
};
// Everything except the editor's own `vscode` module goes in one file,
// including @veolms/contracts (and zod), so the extension has no node_modules.
// Both bundles are cjs, where `import.meta.url` does not exist: it becomes the bundle's own address.
const common: BuildOptions & { metafile: true } = {
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node20",
  sourcemap: !production,
  minify: production,
  metafile: true,
  plugins: [englishOnly],
  banner: {
    js: 'const __importMetaUrl=require("url").pathToFileURL(__filename).href;',
  },
};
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
  // What the learner types in "Try it" runs in this file.
  build({
    ...common,
    entryPoints: ["src/try-child.ts"],
    outfile: `${out}/try-child.js`,
    define: { "import.meta.url": "__importMetaUrl" },
  }),
])
  .then((builds) => {
    const inputs = builds.flatMap((b) => Object.keys(b.metafile.inputs));
    // Says so if a new zod moves them and the line above stops matching.
    if (inputs.some((p) => /zod\/v4\/locales\/(?!(en|index)\.js)/.test(p)))
      throw new Error("zod's other languages are back in the bundle");
    writeFileSync(
      `${out}/package.json`,
      JSON.stringify(makeManifest(readJson("package.json"), flavour), null, 2) +
        "\n",
    );
    mkdirSync(`${out}/media`, { recursive: true });
    // The logo and its icon font are required; the colour logo and the marketplace PNG may be absent.
    for (const file of [`${name}.svg`, `${name}-icons.woff`])
      cpSync(`media/${file}`, `${out}/media/${file}`);
    if (existsSync(`media/${name}-color.svg`))
      cpSync(`media/${name}-color.svg`, `${out}/media/${name}-color.svg`);
    if (production) {
      for (const file of ["README.md", "CHANGELOG.md"])
        cpSync(`store/${file}`, `${out}/${file}`);
      cpSync("../../LICENSE", `${out}/LICENSE`);
      // The libraries inside the two bundles ask for their licence to go with every copy.
      const packages = new Set(
        inputs.flatMap(
          (path) =>
            /^.*node_modules\/(?:@[^/]+\/)?[^/]+(?=\/)/.exec(path)?.[0] ?? [],
        ),
      );
      writeFileSync(
        `${out}/ThirdPartyNotices.txt`,
        "This extension contains the software below, under these licences.\n" +
          [...packages]
            .sort()
            .map((dir) => {
              const { name, version } = readJson(`${dir}/package.json`);
              return `\n==== ${name} ${version} ====\n\n${readFileSync(`${dir}/LICENSE`, "utf8").trim()}\n`;
            })
            .join("") +
          // Shapes copied into the source, which the bundle's file list does not know of.
          `\n==== Phosphor Icons ====\n\n${readFileSync("../web/node_modules/@phosphor-icons/react/LICENSE", "utf8").trim()}\n` +
          // The font the panels' words are set in, copied from the website below.
          `\n==== Manrope ====\n\n${readFileSync("media/manrope-licence.txt", "utf8").trim()}\n` +
          "\n==== Visual Studio Code Codicons ====\n\nCopyright (c) Microsoft Corporation. Some icon shapes are used under the Creative Commons Attribution 4.0 International licence: https://creativecommons.org/licenses/by/4.0/\nSource: https://github.com/microsoft/vscode-codicons\n",
      );
    }
    // The labs list's font, the website's own.
    cpSync(
      "../web/src/assets/fonts/manrope-core.woff2",
      `${out}/media/manrope-core.woff2`,
    );
    // The panel tab's part tiles.
    cpSync("media/tiles", `${out}/media/tiles`, { recursive: true });
    // Get started's pictures, with this build's logo.
    mkdirSync(`${out}/media/walkthrough`, { recursive: true });
    for (const file of readdirSync("media/walkthrough"))
      writeFileSync(
        `${out}/media/walkthrough/${file}`,
        walkthroughArt(readFileSync(`media/walkthrough/${file}`, "utf8"), name),
      );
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
      "try-child.js",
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
