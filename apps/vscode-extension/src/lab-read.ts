import { readdir, realpath } from "node:fs/promises";
import { isAbsolute, join, relative } from "node:path";

import {
  CODING_LIMITS,
  type EditorReadLabFilesResult,
} from "@veolms/contracts";

import { META_DIR } from "./lab-layout.ts";
import { readLabState } from "./lab-state.ts";
import { readIfExists, sha256 } from "./local-fs.ts";
import { checkRelativePath } from "./open-file.ts";

/** A lab's files the page asked for that the extension will not hand over. The message is plain and safe to show. */
export class LabFilesError extends Error {}

export interface LabReaderDeps {
  /** The folder of the lab with this id, when the learner has one. */
  folderOf(assignmentId: string): Promise<string | undefined>;
  check(folder: string, opts: { wait: boolean }): Promise<string>;
  /** Save the folder's open, unsaved files. */
  saveDirty(folder: string): Promise<void>;
  flush(folder: string): Promise<"uploaded" | "nothing" | "failed">;
}

const isInside = (folder: string, path: string) => {
  const from = relative(folder, path);
  return from !== "" && !from.startsWith("..") && !isAbsolute(from);
};

/** The text of a state path, undefined when it is missing, unsafe, or a link out of the folder. */
async function readInside(
  root: string,
  path: string,
): Promise<string | undefined> {
  try {
    const segments = checkRelativePath(path);
    const file = join(root, ...segments);
    const real = await realpath(file).catch(() => undefined);
    if (real === undefined || !isInside(root, real)) return undefined;
    return await readIfExists(real);
  } catch {
    return undefined;
  }
}

// shortcut: a folder this deep or this wide is not a lab; stop looking, treat it as edited.
const MAX_DEPTH = 6;
const MAX_ENTRIES = 2000;

/** True when the folder holds a file the lab does not know (it is never sent or run). */
async function hasStrayFile(
  root: string,
  known: Set<string>,
): Promise<boolean> {
  let seen = 0;
  async function walk(dir: string, depth: number): Promise<boolean> {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (++seen > MAX_ENTRIES) return true;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (relative(root, full) === META_DIR || entry.name === "node_modules")
          continue;
        if (depth >= MAX_DEPTH || (await walk(full, depth + 1))) return true;
      } else if (
        !entry.name.includes(".local-backup") &&
        !known.has(relative(root, full).split("\\").join("/"))
      )
        return true;
    }
    return false;
  }
  return walk(root, 0);
}

/**
 * Reads a lab's local files for the Run tests page. The page's bridge call
 * gives up after 10 s, so nothing here waits for a question to be answered.
 */
export function createLabReader(deps: LabReaderDeps) {
  return {
    async read(assignmentId: string): Promise<EditorReadLabFilesResult> {
      const folder = await deps.folderOf(assignmentId);
      if (!folder)
        throw new LabFilesError("Open this lab from the course list first.");
      if ((await deps.check(folder, { wait: false })) === "blocked")
        throw new LabFilesError(
          "Your online and local code differ. Answer the question in VS Code, then press the button again.",
        );
      await deps.saveDirty(folder);
      // A failed upload does not stop the read: the submission carries its own files.
      await deps.flush(folder);

      const state = await readLabState(folder);
      if (!state || state.assignmentId !== assignmentId)
        throw new LabFilesError("This lab's files are missing. Open it again.");
      const root = await realpath(folder);

      const files: { path: string; content: string }[] = [];
      for (const path of Object.keys(state.files)) {
        const content = await readInside(root, path);
        if (content === undefined) continue;
        if (Buffer.byteLength(content, "utf8") > CODING_LIMITS.maxFileBytes)
          throw new LabFilesError(`${path} is over 64 KB.`);
        files.push({ path, content });
      }

      let ignoredEdits = false;
      for (const [path, hash] of Object.entries(state.readOnly)) {
        const content = await readInside(root, path);
        if (content === undefined || sha256(content) !== hash)
          ignoredEdits = true;
      }
      if (!ignoredEdits)
        ignoredEdits = await hasStrayFile(
          root,
          new Set([
            ...Object.keys(state.files),
            ...Object.keys(state.readOnly),
          ]),
        );
      return { files, ignoredEdits };
    },
  };
}

export type LabReader = ReturnType<typeof createLabReader>;
