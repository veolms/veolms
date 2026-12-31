import { readdir, readFile } from "node:fs/promises";
import { extname, isAbsolute, join, relative, sep } from "node:path";

import { sha256 } from "./local-fs.ts";
import { NODE_LINK } from "./node-ready.ts";

const RUNNABLE = new Set([".js", ".mjs", ".cjs", ".ts", ".mts", ".cts"]);
const TYPESCRIPT = new Set([".ts", ".mts", ".cts"]);

/** Unflagged type stripping arrived in Node 23.6.0 and was backported to 22.18.0 (nodejs.org release notes). */
export function nodeSupportsTs(version: string): boolean {
  const m = /^v?(\d+)\.(\d+)\.(\d+)/.exec(version.trim());
  if (!m) return false;
  const [major, minor] = [Number(m[1]), Number(m[2])];
  return (
    major >= 24 || (major === 23 && minor >= 6) || (major === 22 && minor >= 18)
  );
}

export const isRunnable = (file: string): boolean =>
  RUNNABLE.has(extname(file).toLowerCase());

/** The lab's program as it is on disk, as one hash: its code files and package.json, not what it writes or installs. */
export async function codeStamp(folder: string): Promise<string> {
  const parts: string[] = [];
  const walk = async (dir: string) => {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const path = join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name !== "node_modules" && !e.name.startsWith("."))
          await walk(path);
      } else if (isRunnable(e.name) || e.name === "package.json")
        parts.push(path, await readFile(path, "utf8"));
    }
  };
  await walk(folder);
  return sha256(parts.join("\0"));
}

// Letters, marks (Devanagari vowel signs), numbers, space, dot, dash, underscore, slash:
// nothing a shell treats as syntax. Only a path that passes is sent to the terminal.
const SAFE_PATH = /^[\p{L}\p{M}\p{N} _.\-/]+$/u;

/** undefined when the name could be misread by a shell: nothing must be sent then. */
export function runCommand(relativeFile: string): string | undefined {
  const path = sep === "\\" ? relativeFile.replaceAll("\\", "/") : relativeFile;
  const segments = path.split("/");
  if (
    !SAFE_PATH.test(path) ||
    path.startsWith("-") ||
    segments.some((s) => s === "" || s === "." || s === "..")
  )
    return undefined;
  return `node "./${path}"`;
}

export const UNSAFE_NAME =
  "This file's name has characters the terminal could misread. Rename it using letters, numbers, spaces, dots, dashes or underscores, then press Run again.";

/** The longest known folder that contains the file. */
export function folderOf(
  file: string,
  folders: Iterable<string>,
): string | undefined {
  let best: string | undefined;
  for (const folder of folders) {
    const from = relative(folder, file);
    if (from === "" || from.startsWith("..") || isAbsolute(from)) continue;
    if (best === undefined || folder.length > best.length) best = folder;
  }
  return best;
}

/** Why a run cannot go on, with the way out when there is one. */
export class RunStopped extends Error {
  readonly link?: { label: string; url: string };
  constructor(message: string, link?: { label: string; url: string }) {
    super(message);
    this.link = link;
  }
}

/** `node`: what to start. `none`: the learner has no Node.js of their own. */
export type NodeCheck =
  | { ok: true; node: string; version: string; none?: true }
  | { ok: false; message: string; link?: string };

/** The Node.js this extension itself runs on: the copy inside VS Code. */
const INSIDE = { node: process.execPath, version: process.version };

/**
 * The learner's own Node.js when it can run `file`, else VS Code's copy.
 * `exec` is `execFile` of `node --version` run by the caller.
 */
export async function checkNode(
  deps: {
    exec(command: string, args: string[]): Promise<string>;
    inside?: { node: string; version: string };
  },
  file: string,
): Promise<NodeCheck> {
  const inside = deps.inside ?? INSIDE;
  const runs = (version: string) =>
    !TYPESCRIPT.has(extname(file).toLowerCase()) || nodeSupportsTs(version);
  const own = await deps
    .exec("node", ["--version"])
    .then((v) => v.trim())
    .catch(() => "");
  if (own && runs(own)) return { ok: true, node: "node", version: own };
  if (runs(inside.version))
    return { ok: true, ...inside, ...(!own && { none: true as const }) };
  return {
    ok: false,
    message: `This file is TypeScript. Running it needs Node.js 22.18 or newer (or 23.6 or newer). ${own ? `You have ${own}.` : "Install it, then close and reopen VS Code."}`,
    link: NODE_LINK.url,
  };
}

/**
 * checkNode for one window: their `node --version` is asked once, not before every Run.
 * No Node, a failed ask or a version that could not run the file is asked again next time.
 */
export function createNodeCheck(
  exec: (command: string, args: string[]) => Promise<string>,
  inside?: { node: string; version: string },
) {
  let known: Promise<string> | undefined;
  return async (file: string): Promise<NodeCheck> => {
    const asked = (known ??= exec("node", ["--version"]));
    const check = await checkNode({ exec: () => asked, inside }, file);
    if (!check.ok || check.node !== "node") known = undefined;
    return check;
  };
}

/** A failed Node check as the reason a run stops. */
export const nodeStopped = (check: Extract<NodeCheck, { ok: false }>) =>
  new RunStopped(check.message, check.link ? NODE_LINK : undefined);

/**
 * Opening a lab shows its entry file. Only a lab that is not node or function
 * (web, react) also gets the website's page beside it.
 */
export async function showLab(
  deps: { showFile(file: string): Promise<void>; openPage(): Promise<void> },
  kind: string,
  entryFile: string,
): Promise<void> {
  await deps.showFile(entryFile);
  if (kind !== "node" && kind !== "function") await deps.openPage();
}
