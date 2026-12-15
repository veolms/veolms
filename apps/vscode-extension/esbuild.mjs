import { build } from "esbuild";

// Everything except the editor's own `vscode` module goes in one file,
// including @veolms/contracts (and zod), so the extension has no node_modules.
await build({
  entryPoints: ["src/extension.ts"],
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node20",
  outfile: "dist/extension.js",
  external: ["vscode"],
  sourcemap: true,
  minify: process.argv.includes("--production"),
});
