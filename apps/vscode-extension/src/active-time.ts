/** Without typing or moving in the code for this long, the learner is not counted as coding: the website's own limit. */
const IDLE_MS = 90_000;

/**
 * Seconds spent coding, per lab folder: the time between one thing done in its files
 * and the next. An upload takes what has gathered and the site adds it to the learner's
 * day, capped by the time that really passed.
 */
export function createActiveTime(now: () => number) {
  const gathered = new Map<string, number>();
  let last: { folder: string; at: number } | undefined;
  return {
    /** The learner typed or moved in a file of this lab. */
    mark(folder: string): void {
      const at = now();
      if (last?.folder === folder && at - last.at < IDLE_MS)
        gathered.set(folder, (gathered.get(folder) ?? 0) + at - last.at);
      last = { folder, at };
    },
    /** The folders with at least this many seconds waiting. */
    waiting: (seconds: number): string[] =>
      [...gathered].filter(([, ms]) => ms >= seconds * 1000).map(([f]) => f),
    /** Whole seconds since the last take, at most `most`. The rest waits for the next one. */
    take(folder: string, most: number): number {
      const ms = gathered.get(folder) ?? 0;
      const seconds = Math.min(Math.floor(ms / 1000), most);
      gathered.set(folder, ms - seconds * 1000);
      return seconds;
    },
    /** The upload failed: its seconds go with the next one. */
    giveBack(folder: string, seconds: number): void {
      gathered.set(folder, (gathered.get(folder) ?? 0) + seconds * 1000);
    },
    /** Someone else is signed in: the time was not theirs. */
    clear(): void {
      gathered.clear();
      last = undefined;
    },
  };
}
