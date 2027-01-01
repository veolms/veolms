import path from "node:path";
import { fileURLToPath } from "node:url";

import { PATCH_MARKERS } from "./check-shaka-patch.mjs";

/**
 * Checks what a released site really serves: that the player library its
 * page loads holds our Shaka patch, and which player build it is. To run
 * after a release:
 *
 *   node apps/web/scripts/check-released-player.mjs https://example.com [build]
 *
 * `build` is what the release's own apps/web/build/client/player-build.txt
 * says (see playerBuildMarkPlugin.ts). check-shaka-patch.mjs checks the same
 * patch in a build before it goes out.
 *
 * Nothing of the site is run. The library is named by a chunk the page only
 * loads for a video, so this follows the file names from the page on, those
 * that lead there first. GET requests only.
 */

const TIMEOUT_MS = 15_000;
const MAX_FILES = 20;
const SHAKA_CHUNK = /^shaka-player-.+\.js$/u;
/** A built file as a page or a chunk names it. */
const FILE_NAME = /(?:\/assets\/|["'`]assets\/|["'`]\.\/)([\w.-]+\.js)\b/gu;

/** A file's name without its hash, the same in every build. */
const withoutHash = (file) => file.replace(/-[\w-]{8}\.js$/u, "");

/** The player library's own chunks, then the list of every route's files. */
function rank(name) {
  if (/shaka/iu.test(name)) return 0;
  return name.startsWith("manifest-") ? 1 : 2;
}

/** The text at `url`, and where redirects led; throws a plain sentence. */
async function read(url, timeoutMs) {
  let response;
  let text;
  try {
    response = await fetch(url, {
      headers: { "user-agent": "released-player-check" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    text = await response.text();
  } catch (error) {
    throw new Error(
      `${url} could not be read (${error?.cause?.code ?? error?.name}).`,
    );
  }
  if (!response.ok) throw new Error(`${url} answered ${response.status}.`);
  return { text, url: response.url };
}

/** A script; a site may answer a missing file with its page. */
async function readScript(url, timeoutMs) {
  const { text } = await read(url, timeoutMs);
  if (text.trimStart().startsWith("<")) {
    throw new Error(`${url} is a page, not a script.`);
  }
  return text;
}

/** Every file name on the way from the page to the player library. */
async function followPage(page, timeoutMs) {
  const names = new Set();
  const collect = (text) => {
    for (const [, name] of text.matchAll(FILE_NAME)) names.add(name);
  };
  collect(page.text);
  const seen = new Set();
  while (seen.size < MAX_FILES) {
    const [next] = [...names]
      .filter((name) => !seen.has(name) && !SHAKA_CHUNK.test(name))
      .sort((left, right) => rank(left) - rank(right));
    const found = [...names].some((name) => SHAKA_CHUNK.test(name));
    // The manifest is read in any case: it tells the page's own build.
    if (!next || (found && !next.startsWith("manifest-"))) break;
    seen.add(next);
    try {
      collect(
        await readScript(new URL(`/assets/${next}`, page.url), timeoutMs),
      );
    } catch {
      // Another file may still name the library.
    }
  }
  return [...names];
}

async function findProblem(address, expectedBuild, timeoutMs, result) {
  const page = await read(address, timeoutMs);
  const mark = await read(new URL("/player-build.txt", page.url), timeoutMs)
    .then(({ text }) => text.trim())
    .catch(() => "");
  if (mark.startsWith("/assets/")) result.build = mark;

  const names = await followPage(page, timeoutMs);
  const chunks = names.filter((name) => SHAKA_CHUNK.test(name));
  if (chunks.length === 0) {
    return "The page leads to no shaka-player-*.js, so the patch cannot be checked.";
  }
  for (const chunk of chunks) {
    const url = new URL(`/assets/${chunk}`, page.url);
    const source = await readScript(url, timeoutMs);
    const missing = PATCH_MARKERS.filter(
      ({ pattern }) => !pattern.test(source),
    );
    if (missing.length > 0) {
      return `${url} does not hold our whole Shaka patch, it is missing: ${missing.map(({ name }) => name).join("; ")}.`;
    }
  }
  result.summary = `All ${PATCH_MARKERS.length} Shaka fixes are in ${chunks.join(", ")}.`;

  if (result.build) {
    const current = path.posix.basename(result.build);
    const older = names.find(
      (name) => name !== current && withoutHash(name) === withoutHash(current),
    );
    if (!names.includes(current)) {
      return older
        ? `The page still loads /assets/${older}, of another build than the site's player-build.txt names.`
        : `The page's files do not lead to ${result.build}, which its player-build.txt names, so the build is not proven.`;
    }
    if (older) {
      return `The page still loads /assets/${older} beside ${result.build}, which its player-build.txt names: two builds' player files at once.`;
    }
  }
  if (expectedBuild && !result.build) {
    return "The site has no player-build.txt, so its build cannot be compared.";
  }
  if (expectedBuild && result.build !== expectedBuild) {
    return `The site serves ${result.build}, not the expected build ${expectedBuild}.`;
  }
  return undefined;
}

/**
 * Resolves with the player build the site names (null when it names none)
 * and, when something is wrong, one sentence saying what.
 */
export async function checkReleasedPlayer(
  address,
  expectedBuild,
  timeoutMs = TIMEOUT_MS,
) {
  const result = { build: null, summary: "" };
  try {
    const problem = await findProblem(
      address,
      expectedBuild?.trim(),
      timeoutMs,
      result,
    );
    return problem ? { ...result, problem } : result;
  } catch (error) {
    return { ...result, problem: error.message };
  }
}

const isDirectInvocation =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectInvocation) {
  const [address, expectedBuild] = process.argv.slice(2);
  if (!/^https?:\/\//u.test(address ?? "")) {
    console.error(
      "Give the site's address: node check-released-player.mjs https://example.com [build]",
    );
    process.exitCode = 1;
  } else {
    const { build, summary, problem } = await checkReleasedPlayer(
      address,
      expectedBuild,
    );
    console.log(
      `Player build: found ${build ?? "none"}, expected ${expectedBuild ?? "not given"}.`,
    );
    if (summary) console.log(summary);
    if (problem) {
      console.error(`Released player check: ${problem}`);
      process.exitCode = 1;
    }
  }
}
