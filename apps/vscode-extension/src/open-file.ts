import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { OpenFileError, placeFile, readIfExists } from "./local-fs.ts";

export { OpenFileError };

const MAX_BYTES = 256 * 1024;
const MAX_SEGMENTS = 4;
const ALLOWED_EXTENSIONS = new Set([
  ".js",
  ".mjs",
  ".cjs",
  ".ts",
  ".mts",
  ".cts",
  ".json",
  ".md",
  ".txt",
  ".py",
  ".c",
  ".h",
  ".cpp",
  ".sh",
  ".html",
  ".css",
  ".sql",
  ".yml",
  ".yaml",
]);
const SEGMENT = /^[A-Za-z0-9._-]+$/;
// Windows treats these as devices, with or without an extension.
const DEVICE_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

/**
 * The segments of a relative path the page may ask for: 1 to 4 of
 * `[A-Za-z0-9._-]+`, none starting with a dot, ending in an allowed
 * extension. Anything else (absolute, drive letter, UNC, backslash, NUL,
 * `..`) is refused. No dot-leading name: `.vscode/tasks.json` or
 * `.vscode/settings.json` would run code once the folder is trusted.
 */
export function checkRelativePath(path: unknown): string[] {
  const refuse = () =>
    new OpenFileError(
      "That file name is not allowed. Use a short relative name such as src/index.js.",
    );
  if (typeof path !== "string") throw refuse();
  const segments = path.split("/");
  if (segments.length < 1 || segments.length > MAX_SEGMENTS) throw refuse();
  for (const segment of segments) {
    if (
      !SEGMENT.test(segment) ||
      segment.startsWith(".") ||
      DEVICE_NAME.test(segment)
    )
      throw refuse();
  }
  const name = segments.at(-1)!;
  const dot = name.lastIndexOf(".");
  if (dot <= 0 || !ALLOWED_EXTENSIONS.has(name.slice(dot).toLowerCase()))
    throw new OpenFileError("That kind of file cannot be opened from a page.");
  return segments;
}

/** Which lesson the panel has open: the folder its files go to. */
export interface LessonFolder {
  site: string;
  courseSlug: string;
  lessonSlug: string;
}

const clean = (text: string, fallback: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || fallback;

/** `<site host>/<course slug>/<lesson slug>`, each made of a-z, 0-9 and dashes only. */
export function lessonFolderParts(folder: LessonFolder): string[] {
  return [
    clean(new URL(folder.site).host, "site"),
    clean(folder.courseSlug, "course"),
    clean(folder.lessonSlug, "lesson"),
  ];
}

export interface FileOpenerDeps {
  /** `~/VeoLMS`. */
  root: string;
  /** Overwrite / Keep mine: true to replace the learner's file. */
  confirmOverwrite(file: string): PromiseLike<boolean>;
  open(file: string): PromiseLike<unknown>;
}

/**
 * `editor:openFile`: write what a page sent into the lesson's folder, then
 * open it. Page and content are untrusted: the path is checked by name, then
 * again by where it really lands once links are followed.
 */
export function createFileOpener({
  root,
  confirmOverwrite,
  open,
}: FileOpenerDeps) {
  return async function openFile(
    lesson: LessonFolder,
    path: unknown,
    content: unknown,
  ): Promise<void> {
    const segments = checkRelativePath(path);
    if (typeof content !== "string")
      throw new OpenFileError("The file had no text.");
    if (Buffer.byteLength(content, "utf8") > MAX_BYTES)
      throw new OpenFileError("That file is too big (256 KB at most).");

    const file = await placeFile(
      join(root, ...lessonFolderParts(lesson)),
      segments,
    );
    const current = await readIfExists(file);
    if (current !== undefined) {
      if (current !== content) {
        if (!(await confirmOverwrite(file))) {
          await open(file);
          return;
        }
        await writeFile(file, content, "utf8");
      }
    } else {
      await writeFile(file, content, { encoding: "utf8", flag: "wx" });
    }
    await open(file);
  };
}
