import { createHash } from "node:crypto";
import { lstat, mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative } from "node:path";

/** A file the page asked for that the extension will not write. The message is plain and safe to show. */
export class OpenFileError extends Error {}

export const sha256 = (text: string): string =>
  createHash("sha256").update(text, "utf8").digest("hex");

const isInside = (folder: string, path: string) => {
  const from = relative(folder, path);
  return from !== "" && !from.startsWith("..") && !isAbsolute(from);
};

/**
 * Make the folders for `segments` under `base` and return the file's absolute
 * path. One folder at a time, each checked to really sit inside `base`, so a
 * link out of it is seen before anything is made behind it. Names are not
 * judged here: callers check them first.
 */
export async function placeFile(
  base: string,
  segments: string[],
): Promise<string> {
  const outside = () =>
    new OpenFileError("That file would be outside the lesson folder.");
  await mkdir(base, { recursive: true });
  const inside = await realpath(base);
  let dir = inside;
  for (const segment of segments.slice(0, -1)) {
    const next = join(dir, segment);
    await mkdir(next, { recursive: true });
    dir = await realpath(next);
    if (!isInside(inside, dir)) throw outside();
  }
  const file = join(dir, segments.at(-1)!);
  const real = await realpath(file).catch(() => undefined);
  if (real !== undefined && !isInside(inside, real)) throw outside();
  return file;
}

export async function readIfExists(file: string): Promise<string | undefined> {
  try {
    return await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

/** First free of `<file>.local-backup`, `<file>.local-backup-2`, ... (a dangling link counts as taken). */
export async function backupPath(file: string): Promise<string> {
  for (let n = 1; ; n++) {
    const candidate = `${file}.local-backup${n === 1 ? "" : `-${n}`}`;
    if (
      await lstat(candidate).then(
        () => false,
        () => true,
      )
    )
      return candidate;
  }
}

/** Write `content`; different text already there is kept as a backup first. */
export async function writeKeepingMine(
  file: string,
  content: string,
): Promise<"written" | "same" | "backed-up"> {
  const current = await readIfExists(file);
  if (current === content) return "same";
  if (current === undefined) {
    await writeFile(file, content, { encoding: "utf8", flag: "wx" });
    return "written";
  }
  await writeFile(await backupPath(file), current, {
    encoding: "utf8",
    flag: "wx",
  });
  await writeFile(file, content, "utf8");
  return "backed-up";
}
