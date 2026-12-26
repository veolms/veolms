import { storageUnavailable, writeBatch } from "./draftDb";
import { isTabAlive, oneTabAtATime, tabId } from "./tabLock";
import type { KeptRecord } from "./types";

/** While values keep changing, at most one write this often. */
const BATCH_MS = 100;
/** After this long with no change, one write that waits for the disk. */
const SETTLE_MS = 1_000;

/** Writes waiting to go: a record to put, or null to delete its key. */
const waiting = new Map<string, KeptRecord | null>();
/**
 * Written in the quick mode since the last write that waited for the disk:
 * a strict write sends them again, so the disk has them all.
 */
const unsynced = new Map<string, KeptRecord | null>();
/** In the write that runs now. */
let writing: ReadonlyMap<string, KeptRecord | null> = new Map();
/** This tab has a copy under `LEFT_PREFIX`. */
let leftCopy = false;
let running: Promise<void> | null = null;
let batchTimer: ReturnType<typeof setTimeout> | null = null;
let settleTimer: ReturnType<typeof setTimeout> | null = null;
/** When the last write began (ms since 1970), for the BATCH_MS spacing. */
let lastWriteAt = 0;
/** The last write failed: its retries are spaced SETTLE_MS, not BATCH_MS. */
let failing = false;
let listening = false;
let persistAsked = false;
const failingListeners = new Set<(failing: boolean) => void>();

function setFailing(next: boolean) {
  if (failing === next) return;
  failing = next;
  for (const listener of failingListeners) listener(next);
}

/**
 * Calls `listener` now and whenever writes start or stop failing (the disk
 * is full, or the browser refuses them), until the returned function is
 * called. A failed write is retried; this tells the page its changes are
 * not on this computer yet.
 */
export function onWriteFailing(
  listener: (failing: boolean) => void,
): () => void {
  failingListeners.add(listener);
  listener(failing);
  return () => void failingListeners.delete(listener);
}

/**
 * What had not reached the database when a tab went away, one entry per tab:
 * a write begun then does not always arrive, and typing can be waiting behind
 * a write to a slow disk. localStorage is written before the page goes.
 */
const LEFT_PREFIX = "veolms-editor-drafts-left:";

/** Copies what is not in the database yet, or drops the copy once all is. */
function copyLeft(): void {
  const owed = [...writing, ...waiting];
  try {
    if (owed.length > 0) {
      localStorage.setItem(LEFT_PREFIX + tabId, JSON.stringify(owed));
      leftCopy = true;
    } else if (leftCopy) {
      localStorage.removeItem(LEFT_PREFIX + tabId);
      leftCopy = false;
    }
  } catch {
    // Too large, or no storage: the database write is all there is.
  }
}

const leftNames = () =>
  Object.keys(localStorage).filter((name) => name.startsWith(LEFT_PREFIX));
const readLeft = (name: string): [string, KeptRecord | null][] =>
  JSON.parse(localStorage.getItem(name) ?? "[]");

/** Puts what closed tabs left behind (`copyLeft`) in the database. */
export async function takeLeft(): Promise<void> {
  try {
    for (const name of leftNames()) {
      // A tab only hidden writes its own.
      if (await isTabAlive(name.slice(LEFT_PREFIX.length))) continue;
      // Read only once it is this tab's turn: a copy another tab has put back
      // is gone by then, and what was discarded since must not return.
      await oneTabAtATime(name, async () => {
        // Oldest first, so a key's newest entry is the one that stays.
        const left = new Map(readLeft(name));
        const stored = await writeBatch(
          [...left.values()].filter((record) => record !== null),
          [...left].filter(([, record]) => !record).map(([key]) => key),
          false,
        );
        if (stored) localStorage.removeItem(name);
      });
    }
  } catch {
    // Unreadable or no storage: the page opens with what the database has.
  }
}

/** Whether everything reached storage; what did not stays waiting. */
async function writeOnce(strict: boolean): Promise<boolean> {
  // One entry per key: the newest wins (a later delete over an older put).
  const batch = new Map(strict ? [...unsynced, ...waiting] : waiting);
  if (strict) unsynced.clear();
  else for (const [key, record] of waiting) unsynced.set(key, record);
  waiting.clear();
  writing = batch;
  const puts: KeptRecord[] = [];
  const deletes: string[] = [];
  for (const [key, record] of batch) {
    if (record) puts.push(record);
    else deletes.push(key);
  }
  // Puts go before deletes; a failed batch is queued again whole (below).
  const done = await writeBatch(puts, deletes, strict);
  writing = new Map();
  // No storage at all: nothing was kept, and trying again is pointless (the
  // page says so: see the provider's `unavailable`).
  if (storageUnavailable()) return false;
  // A failed write is tried again, never dropped: the key's newer change,
  // if one came meanwhile, is the one to keep.
  if (!done) {
    for (const record of puts) {
      if (!waiting.has(record.key)) waiting.set(record.key, record);
    }
    for (const key of deletes) if (!waiting.has(key)) waiting.set(key, null);
  }
  // The page came back (it was only hidden): its copy is out of date now.
  if (leftCopy) copyLeft();
  return done;
}

/**
 * Writes everything waiting. One write runs at a time; what arrives while
 * it runs goes in the next. `strict` waits for the disk.
 */
export function flush(strict: boolean): Promise<void> {
  if (batchTimer) {
    clearTimeout(batchTimer);
    batchTimer = null;
  }
  // When it ends, ask again for the same kind of write: what came meanwhile
  // is owed, and a strict caller is owed a strict write over everything not
  // yet on the disk, even when a quick one was started in between (by the
  // `finally` below).
  if (running) return running.then(() => flush(strict));
  if (waiting.size === 0 && (!strict || unsynced.size === 0)) {
    return Promise.resolve();
  }
  lastWriteAt = Date.now();
  const current = writeOnce(strict)
    .then((ok) => setFailing(!ok))
    .finally(() => {
      running = null;
      if (waiting.size > 0) schedule();
    });
  running = current;
  return current;
}

function schedule() {
  // While a write runs, what arrives goes as soon as it ends (see flush).
  // Otherwise a change goes at once, or BATCH_MS after the last write
  // began: a timer alone can fire too late, after a reload has begun, and
  // a write begun on pagehide does not always reach the disk.
  if (!batchTimer && !running) {
    const wait = lastWriteAt + (failing ? SETTLE_MS : BATCH_MS) - Date.now();
    if (wait <= 0) {
      void flush(false);
    } else {
      batchTimer = setTimeout(() => {
        batchTimer = null;
        void flush(false);
      }, wait);
    }
  }
  if (settleTimer) clearTimeout(settleTimer);
  settleTimer = setTimeout(() => {
    settleTimer = null;
    void flush(true);
  }, SETTLE_MS);
}

function listen() {
  if (listening || typeof window === "undefined") return;
  listening = true;
  // Leaving a box: write now, in the quick mode. A write that waits for the
  // disk can take half a second, and the next box's typing waits behind it:
  // a reload then loses that typing. Waiting for the disk is left to a
  // pause (SETTLE_MS) and to the tab going away.
  window.addEventListener("focusout", () => void flush(false), true);
  // Hiding the tab, or the page going away: write to disk, with a copy of
  // what may not get there.
  const leave = () => {
    copyLeft();
    void flush(true);
  };
  window.addEventListener("pagehide", leave);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") leave();
  });
}

function askToPersist() {
  if (persistAsked) return;
  persistAsked = true;
  // Asks the browser not to clear this site's storage when the disk runs
  // low. Chrome decides silently; others may ask the person once.
  void navigator.storage?.persist?.().catch(() => false);
}

/**
 * Keeps a record: written within a tenth of a second. A record of nothing
 * (`value` undefined) forgets the key instead: kept, it would come back as
 * a restore notice for work that was saved or cleared on purpose.
 */
export function stage(record: KeptRecord): void {
  if (record.value === undefined) {
    remove(record.key);
    return;
  }
  listen();
  askToPersist();
  waiting.set(record.key, record);
  schedule();
}

const forgotten = new Set<(key: string) => void>();

/**
 * Calls `listener` with the key of every record `remove` forgets, until the
 * returned function is called (for an older copy of a draft kept elsewhere).
 */
export function onForgotten(listener: (key: string) => void): () => void {
  forgotten.add(listener);
  return () => void forgotten.delete(listener);
}

/**
 * Forgets a record. `answered` false (Use mine) keeps an older copy of the
 * draft in localStorage: the text is only on screen until its new copy is stored.
 */
export function remove(key: string, answered = true): void {
  listen();
  waiting.set(key, null);
  if (answered) for (const listener of forgotten) listener(key);
  schedule();
}

/**
 * Forgets a record the person threw away, also in what closed tabs left
 * behind: a copy `takeLeft` could not store yet must not bring it back.
 */
export function throwAway(key: string): void {
  remove(key);
  try {
    for (const name of leftNames()) {
      const left = readLeft(name);
      const rest = left.filter(([other]) => other !== key);
      if (rest.length < left.length)
        localStorage.setItem(name, JSON.stringify(rest));
    }
  } catch {
    // Unreadable or no storage: `takeLeft` cannot read it either.
  }
}

/** Whether a record is still waiting to be written (for a just-staged key). */
export function waitingRecord(key: string): KeptRecord | null | undefined {
  return waiting.get(key);
}
