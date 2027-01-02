import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Fails the web build when the player library in it was built without
 * patches/shaka-player@5.2.7.patch (docs/video-hls-av-sync.md).
 *
 * shaka-patch.test.ts reads the installed package of this workspace. A
 * repository that builds this site from its own workspace has to register the
 * patch there too; without it the install succeeds, every test here passes
 * and the site is built with plain Shaka. So this reads the built file.
 */

/** The `shaka-player` chunk (`manualChunks` in vite.config.ts). */
const SHAKA_CHUNK = /^shaka-player-.+\.js$/u;

/**
 * One pattern for each fix of the patch, found only in a patched file. The
 * bundler minifies Shaka's own minified build again: it renames local
 * variables and may write 9E4 as 9e4, but leaves property names (`.kd`,
 * `.pts`) alone. Match no variable name. Property names were made up by
 * Shaka's build: derive the patterns again when Shaka is upgraded.
 */
export const PATCH_MARKERS = [
  {
    // Math.abs(video[0].pts/9E4-mediaTimestamp)<1
    name: "split TS audio placed by its own head start (media_source_engine.js)",
    pattern: /\[0\]\.pts\/9e4-/iu,
  },
  {
    // safeMargin?(mediaState.seeked=!0, …
    name: "next append re-anchored after a buffer cut (streaming_engine.js)",
    pattern: /\?\([\w$]+\.kd=!0,/u,
  },
  {
    // if (iterator) { ref = iterator.next().value; } if (!ref) { ref = …
    // Plain Shaka asks `iterator.current()` first, one piece too early.
    name: "prepared lesson fetches the piece it starts with (preload_manager.js)",
    pattern:
      /&&\([\w$]+=[\w$]+\.next\(\)\.value\)[;,][\w$]+\|\|(?:\([\w$]+)?=[\w$]+\.segmentIndex\.Ib\(\)/u,
  },
  {
    // processRange = (start, length) => { currentIv = iv; let offset = start; …
    name: "every protected range of a sample decrypted on its own (clearkey_webcrypto_decryptor.js)",
    pattern:
      /\{[\w$]+=[\w$]+[;,](?:var )?[\w$]+=[\w$]+[;,][^{}]*\{\}[^{}]*\{wd:void 0,Xf:/u,
  },
  {
    // if (cryptBlocks === 0 || skipBlocks === 0) { cryptBlocks = 1e9; skipBlocks = 0; }
    name: "sound decrypted in one call per frame (decryptSampleCbcs_)",
    pattern: /\([\w$]+===0\|\|[\w$]+===0\)&&\([\w$]+=1e9,[\w$]+=0\)/iu,
  },
];

async function findShakaChunks(assetsDirectory) {
  try {
    const names = await readdir(assetsDirectory);
    return names.filter((name) => SHAKA_CHUNK.test(name)).sort();
  } catch (error) {
    if (error?.code === "ENOENT") return [];
    throw error;
  }
}

/**
 * Checks the client build. Resolves with a summary when every player library
 * file holds every marker; rejects with the reason otherwise.
 */
export async function checkShakaPatch(clientBuildDirectory) {
  const assetsDirectory = path.join(clientBuildDirectory, "assets");
  const chunks = await findShakaChunks(assetsDirectory);
  if (chunks.length === 0) {
    throw new Error(
      `Shaka patch check: no shaka-player-*.js in ${assetsDirectory}, so the patch cannot be checked.`,
    );
  }

  const failures = [];
  for (const chunk of chunks) {
    const source = await readFile(path.join(assetsDirectory, chunk), "utf8");
    const missing = PATCH_MARKERS.filter(
      ({ pattern }) => !pattern.test(source),
    ).map(({ name }) => name);
    if (missing.length > 0) {
      failures.push(`${chunk} is missing: ${missing.join("; ")}`);
    }
  }
  if (failures.length > 0) {
    throw new Error(
      `Shaka patch check: ${failures.join(". ")}. Register patches/shaka-player@5.2.7.patch under patchedDependencies in the pnpm-workspace.yaml of the workspace that builds the site, then install again.`,
    );
  }
  return `Shaka patch check: all ${PATCH_MARKERS.length} fixes are in ${chunks.join(", ")}.`;
}

const isDirectInvocation =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectInvocation) {
  const directory = path.resolve(
    process.argv[2] ??
      path.join(
        path.dirname(fileURLToPath(import.meta.url)),
        "../build/client",
      ),
  );
  try {
    console.log(await checkShakaPatch(directory));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
