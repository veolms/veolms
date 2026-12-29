import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

/**
 * V8's "explicit compile hint": a script whose first line is this comment
 * has all its functions compiled on a background thread while it downloads,
 * instead of one by one on the page's own thread as each is first called.
 * Chrome 136 and later read it; other browsers see a comment.
 *
 * It matters here because Chrome does not reuse its saved compiled code for
 * module scripts (it does for classic ones), so every opening compiled the
 * whole start on the page's thread again: about 0.3 s of a phone's start
 * (vivo V2055, admin home, 2 Dec 2026). With the hint, a module's
 * page-thread compiling roughly halved in a test, the rest moving to a
 * background thread.
 *
 * Only the start is marked: the scripts every built page imports before it
 * can run (the page's own inline imports and everything they import, for
 * every page in the build). A piece loaded later is compiled as it is used,
 * as before, rather than whole for nothing.
 */
const HINT = "//# allFunctionsCalledOnLoad\n";

const PAGE_IMPORT =
  /import\s*(?:[\w$*{},\s]+?from)?\s*["']\/assets\/([\w.-]+\.js)["']|import\(\s*["']\/assets\/([\w.-]+\.js)["']\s*\)/g;
const CHUNK_IMPORT =
  /(?:^|[;}\s])(?:import|export)\s*(?:[\w$*{},\s]+?from)?\s*["']\.\/([\w.-]+\.js)["']/g;

async function* htmlFiles(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "assets") yield* htmlFiles(file);
    } else if (entry.name.endsWith(".html")) {
      yield file;
    }
  }
}

/** The scripts a page imports before it can run. */
export function pageImports(html) {
  return Array.from(
    html.matchAll(PAGE_IMPORT),
    // A copy: a name cut from a page would keep the whole page in memory.
    (match) => Buffer.from(match[1] ?? match[2]).toString(),
  );
}

/**
 * `imports`: the scripts some pages import, already read from them; without
 * it they are read from every page of the build.
 */
export async function markStartScripts(clientBuildDirectory, { imports } = {}) {
  const assets = path.join(clientBuildDirectory, "assets");
  const pending = new Set(imports);
  if (!imports) {
    for await (const file of htmlFiles(clientBuildDirectory)) {
      for (const name of pageImports(await readFile(file, "utf8"))) {
        pending.add(name);
      }
    }
  }
  const start = new Set();
  const queue = [...pending];
  while (queue.length > 0) {
    const name = queue.pop();
    if (start.has(name)) continue;
    let code;
    try {
      code = await readFile(path.join(assets, name), "utf8");
    } catch {
      continue;
    }
    start.add(name);
    for (const match of code.matchAll(CHUNK_IMPORT)) queue.push(match[1]);
  }
  let marked = 0;
  for (const name of start) {
    const file = path.join(assets, name);
    const code = await readFile(file, "utf8");
    if (code.startsWith(HINT)) continue;
    await writeFile(file, HINT + code);
    marked += 1;
  }
  console.log(
    `Compile hint: ${marked} start scripts marked (of ${start.size} in the start).`,
  );
}
