import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

/**
 * Tailwind writes `group-has-[…]` and `peer-has-[…]` as
 * `:is(:where(.group):has(…) *)`. With one such rule in the site, Chrome
 * restyles the whole page whenever an element is added or removed anywhere:
 * 16,000 elements instead of 3,000 for one change of lesson (Dec 2026).
 * `[:where(<the group>):has(…)_&]:` (for a peer `~&`) matches the same
 * elements without that.
 */
const WIDE_RULE =
  /[^{}]*:is\(:where\(\.(?:group|peer)[^)]*\)[^\s{},]*:has\([^{}]*\*\)[^{}]*/gu;

/** Rejects, naming the rules, when a stylesheet of the build holds one. */
export async function checkGroupHas(clientBuildDirectory) {
  const assets = path.join(clientBuildDirectory, "assets");
  const found = [];
  for (const name of await readdir(assets)) {
    if (!name.endsWith(".css")) continue;
    const css = await readFile(path.join(assets, name), "utf8");
    for (const [rule] of css.matchAll(WIDE_RULE)) {
      found.push(`${name}: ${rule}`);
    }
  }
  if (found.length > 0) {
    throw new Error(
      `These rules make Chrome restyle the whole page. Write group-has-[…] as [:where(<the group>):has(…)_&], and peer-has-[…] as [:where(<the peer>):has(…)~&]:\n${found.join("\n")}`,
    );
  }
}
