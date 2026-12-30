import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

/** Node's words for `try-child` as it is in the source; the extension starts the built one. */
export const TRY_CHILD = [
  "--import",
  pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href,
  fileURLToPath(new URL("../try-child.ts", import.meta.url)),
];
