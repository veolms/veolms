import { randomUUID } from "node:crypto";
import { mkdir, rename, rm, stat } from "node:fs/promises";
import { dirname } from "node:path";

/** A lock not touched for this long was left by a window that crashed. */
const STALE_MS = 30_000;
const RETRY_MS = 20;

const busy = new Set(["EEXIST", "EPERM", "EACCES", "EBUSY"]);

/**
 * Runs `work` while holding `lock`, a folder: of two windows (or processes) asking,
 * one gets it, the other waits. A folder is made in one step, so there is no moment
 * where it exists but is not yet claimed. A stale one is renamed away, which only one
 * taker wins. The work is a quick read-and-write, so a wait is short.
 * shortcut: a taker that sees a stale lock just as another taker makes a fresh one can move the fresh one; a crashed window plus a race, rare enough to leave.
 */
export async function withFileLock<T>(
  lock: string,
  work: () => Promise<T>,
): Promise<T> {
  for (;;) {
    try {
      await mkdir(lock);
      break;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ENOENT") {
        await mkdir(dirname(lock), { recursive: true });
        continue;
      }
      if (!busy.has(code ?? "")) throw error;
      const made = (await stat(lock).catch(() => undefined))?.mtimeMs;
      if (made !== undefined && Date.now() - made > STALE_MS) {
        const aside = `${lock}.stale-${randomUUID()}`;
        if (
          await rename(lock, aside).then(
            () => true,
            () => false,
          )
        )
          await rm(aside, { recursive: true, force: true });
      } else await new Promise((r) => setTimeout(r, RETRY_MS));
    }
  }
  try {
    return await work();
  } finally {
    await rm(lock, { recursive: true, force: true });
  }
}
