import { readdir, readFile, realpath } from "node:fs/promises";
import { isAbsolute, join, relative } from "node:path";

import {
  CODING_LIMITS,
  type EditorReadLabFilesResult,
} from "@veolms/contracts";

import { META_DIR } from "./lab-layout.ts";
import { readLabState } from "./lab-state.ts";
import { sha256 } from "./local-fs.ts";
import { checkRelativePath } from "./open-file.ts";

/** A lab's files the page asked for that the extension will not hand over. The message is plain and safe to show. */
export class LabFilesError extends Error {}

export interface LabReaderDeps {
  /** The folder of the lab with this id, when the learner has one. */
  folderOf(assignmentId: string): Promise<string | undefined>;
  /** "offline" and "signed-out" (a 401): no answer from the site. "error": this computer's files. "failed": the site refused. */
  check(folder: string, opts: { wait: boolean }): Promise<string>;
  /** Save the folder's open, unsaved files. */
  saveDirty(folder: string): Promise<void>;
  /** "blocked": a question about newer online code is open. */
  flush(folder: string): Promise<"uploaded" | "nothing" | "failed" | "blocked">;
}

const isInside = (folder: string, path: string) => {
  const from = relative(folder, path);
  return from !== "" && !from.startsWith("..") && !isAbsolute(from);
};

const isMissing = (error: unknown) =>
  (error as NodeJS.ErrnoException).code === "ENOENT";

/**
 * The text of a state path. undefined only when the name is unsafe (never
 * read) or the file is not there; a file that is there but cannot be read, or
 * that is a link out of the folder, is an error, never silently left out.
 */
async function readInside(
  root: string,
  path: string,
): Promise<string | undefined> {
  let segments: string[];
  try {
    segments = checkRelativePath(path);
  } catch {
    return undefined;
  }
  const unreadable = () =>
    new LabFilesError(
      `${path} could not be read. Close any program using it, then press the button again.`,
    );
  let real: string;
  try {
    real = await realpath(join(root, ...segments));
  } catch (error) {
    if (isMissing(error)) return undefined;
    throw unreadable();
  }
  if (!isInside(root, real))
    throw new LabFilesError(`${path} is outside the lab folder.`);
  try {
    return await readFile(real, "utf8");
  } catch (error) {
    if (isMissing(error)) return undefined;
    throw unreadable();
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
 * `allowOffline` (Run & check): an unreachable site does not stop the read, the
 * files on disk are what runs. The page keeps the stop: it submits online itself.
 */
export function createLabReader(deps: LabReaderDeps) {
  return {
    async read(
      assignmentId: string,
      opts: { allowOffline?: boolean } = {},
    ): Promise<EditorReadLabFilesResult> {
      const folder = await deps.folderOf(assignmentId);
      if (!folder)
        throw new LabFilesError("Open this lab from the course list first.");
      // Unsaved edits are saved first, so the check sees them and never pulls over them.
      await deps.saveDirty(folder);
      const differ = () =>
        new LabFilesError(
          "Your online and local code differ. Answer the question in VS Code, then press the button again.",
        );
      const checked = await deps.check(folder, { wait: false });
      if (checked === "error")
        throw new LabFilesError(
          "The lab files could not be read on this computer. Close any program using them and check the folder, then press the button again.",
        );
      // Only a site that gave no answer may be run past (offline, or signed out): one that answered and refused is not.
      if (checked === "failed")
        throw new LabFilesError(
          "The site would not check your code. Open this lab from the course list again.",
        );
      const offline = checked === "offline" || checked === "signed-out";
      if (offline && !opts.allowOffline)
        throw new LabFilesError(
          checked === "signed-out"
            ? "You are signed out of the site. Sign in, then press the button again."
            : "Could not reach the site to check your code. Try again.",
        );
      if (checked === "blocked") throw differ();
      // A failed upload does not stop the read: the submission carries its own files.
      // A flush can open a new question (the online draft moved meanwhile).
      // Offline there is nothing to upload: the site was just tried, and the check is not asked twice.
      if (!offline && (await deps.flush(folder)) === "blocked") throw differ();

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
