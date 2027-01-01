import { readdir } from "node:fs/promises";
import { join, posix, win32 } from "node:path";

import { META_DIR } from "./lab-layout.ts";
import { LAB_STATE_FILE, readLabState, type LabState } from "./lab-state.ts";
import { readIfExists } from "./local-fs.ts";
import { EXAMPLES_MARKER } from "./quiz-examples.ts";

// <course>/<lesson>/<lab> is three deep; one more leaves room.
const MAX_DEPTH = 4;

/**
 * Folders under `root` that carry `.procodrr/<marker>`. A folder is found by
 * its marker, never by its name, so a learner may rename or move it within the
 * workspace. Lab folders use `lab.json`; example folders add their own marker.
 */
export async function findMarkedFolders(
  root: string,
  marker: string,
): Promise<string[]> {
  const found: string[] = [];
  async function walk(dir: string, depth: number): Promise<void> {
    if ((await readIfExists(join(dir, META_DIR, marker))) !== undefined)
      found.push(dir);
    if (depth >= MAX_DEPTH) return;
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries)
      // isDirectory() is false for a link, so a link out of the workspace is never followed.
      if (
        entry.isDirectory() &&
        !entry.name.startsWith(".") &&
        entry.name !== "node_modules"
      )
        await walk(join(dir, entry.name), depth + 1);
  }
  await walk(root, 0);
  return found;
}

/** The lab folders under `root` with their state. */
export async function findLabFolders(
  root: string,
): Promise<{ folder: string; state: LabState }[]> {
  const labs: { folder: string; state: LabState }[] = [];
  for (const folder of await findMarkedFolders(root, LAB_STATE_FILE)) {
    const state = await readLabState(folder);
    if (state) labs.push({ folder, state });
  }
  return labs;
}

/**
 * The folders the extension knows of: found at start, added as they are made.
 * `list` is lab folders only (they sync); `runnable` adds the quiz example
 * folders, where Run works but nothing syncs.
 */
export function createKnownLabFolders(
  platform: NodeJS.Platform = process.platform,
) {
  const known = new Set<string>();
  const examples = new Set<string>();
  // One spelling per folder: VS Code says "d:\…" where a real path says "D:\…",
  // and terminals and sync locks are keyed by the text.
  const key =
    platform === "win32"
      ? (folder: string) => win32.resolve(folder).toLowerCase()
      : (folder: string) => posix.resolve(folder);
  /** The spelling already kept for `folder`, or `folder` itself, now kept. */
  const keep = (set: Set<string>, folder: string): string => {
    const wanted = key(folder);
    for (const kept of set) if (key(kept) === wanted) return kept;
    set.add(folder);
    return folder;
  };
  return {
    add: (folder: string) => keep(known, folder),
    addExamples: (folder: string) => keep(examples, folder),
    list: () => [...known],
    runnable: () => [...known, ...examples],
    async scan(roots: string[]): Promise<void> {
      for (const root of roots) {
        for (const { folder } of await findLabFolders(root))
          keep(known, folder);
        for (const folder of await findMarkedFolders(root, EXAMPLES_MARKER))
          keep(examples, folder);
      }
    },
  };
}
