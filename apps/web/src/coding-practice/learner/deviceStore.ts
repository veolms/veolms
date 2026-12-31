import type { CodingFile, SubmitCodingRequest } from "@veolms/contracts";

/**
 * What the device keeps for coding lessons: the code being written (saved
 * on every change, so a crash or a closed tab loses nothing), a submit that
 * could not reach the server, and which hints were opened. Capped so many
 * lessons never fill the browser's storage: each account's 30 most recent
 * drafts and about 1 MB in all, oldest dropped first.
 *
 * Everything is kept per account (`deviceKey`): on a shared computer the next
 * learner never sees, saves, submits or pushes out the last one's work.
 * Entries from before that name no account: they are never read, and make
 * room for whoever writes next.
 */

/** Null while no account is known: nothing is read or kept then. */
export const deviceKey = (
  userId: string | null | undefined,
  assignmentId: string,
) => (userId ? `${userId}:${assignmentId}` : null);

const DRAFT_PREFIX = "veolms:coding-draft:";
const DRAFT_INDEX = "veolms:coding-drafts";
const SUBMIT_PREFIX = "veolms:coding-submit:";
const HINTS_PREFIX = "veolms:coding-hints:";
const MAX_DRAFTS = 30;
const MAX_TOTAL_CHARS = 1_000_000;

export interface DeviceDraft {
  versionId: string;
  files: CodingFile[];
  /** When it was kept, by this device's clock. */
  savedAt: number;
  /**
   * The server's copy this device last had (its `updatedAt`, by the
   * server's clock), so the two copies are compared on one clock.
   */
  serverAt?: number;
}

interface IndexEntry {
  id: string;
  size: number;
}

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

function readJson<T>(key: string): T | null {
  try {
    const raw = storage()?.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function readIndex(): IndexEntry[] {
  const index = readJson<IndexEntry[]>(DRAFT_INDEX);
  return Array.isArray(index) ? index : [];
}

function writeIndex(index: IndexEntry[]) {
  try {
    storage()?.setItem(DRAFT_INDEX, JSON.stringify(index));
  } catch {
    /* storage full or blocked: the drafts still work this session */
  }
}

export function readDeviceDraft(key: string | null): DeviceDraft | null {
  const draft = key && readJson<DeviceDraft>(DRAFT_PREFIX + key);
  return draft && Array.isArray(draft.files) ? draft : null;
}

export function writeDeviceDraft(key: string | null, draft: DeviceDraft) {
  const store = storage();
  if (!store || !key) return;
  const text = JSON.stringify(draft);
  const account = key.slice(0, key.indexOf(":") + 1);
  const mine: IndexEntry[] = [{ id: key, size: text.length }];
  const ownerless: IndexEntry[] = [];
  const others: IndexEntry[] = [];
  const earlier = readIndex().filter((entry) => entry.id !== key);
  for (const entry of earlier) {
    if (!entry.id.includes(":")) ownerless.push(entry);
    else (entry.id.startsWith(account) ? mine : others).push(entry);
  }
  // Shown to nobody, so first out.
  mine.push(...ownerless);
  const removed: [string, string][] = [];
  const drop = (entry: IndexEntry) => {
    const name = DRAFT_PREFIX + entry.id;
    const value = store.getItem(name);
    if (value !== null) removed.push([name, value]);
    store.removeItem(name);
  };
  // Oldest out first, by count and by size.
  let total = mine.reduce((sum, entry) => sum + entry.size, 0);
  while (
    mine.length > MAX_DRAFTS ||
    (total > MAX_TOTAL_CHARS && mine.length > 1)
  ) {
    const dropped = mine.pop()!;
    total -= dropped.size;
    drop(dropped);
  }
  for (;;) {
    try {
      store.setItem(DRAFT_PREFIX + key, text);
      // Newest first across accounts: that order says who gives room next.
      const kept = new Set([...mine, ...others]);
      writeIndex([mine[0]!, ...earlier.filter((entry) => kept.has(entry))]);
      return;
    } catch {
      // The browser has no room left: drop the oldest other draft and try
      // again, another account's only when this one has no more to give.
      const dropped = mine.length > 1 ? mine.pop() : others.pop();
      if (!dropped) break;
      drop(dropped);
    }
  }
  // It fits nowhere (a huge paste): nobody's work is dropped for nothing.
  for (const [name, value] of removed) {
    try {
      if (store.getItem(name) === null) store.setItem(name, value);
    } catch {
      /* another tab took the room; a smaller one may still fit */
    }
  }
}

/**
 * A submit the server has not confirmed; sent again when the lesson opens.
 * Kept per account, so on a shared computer one learner's code is never sent
 * as another's. Nothing is read or kept without a known account.
 */
const submitKey = (userId: string, assignmentId: string) =>
  `${SUBMIT_PREFIX}${userId}:${assignmentId}`;

/** The questions with a submit of this account still to be sent. */
export function pendingSubmitIds(userId: string): string[] {
  const store = storage();
  if (!store) return [];
  const mine = submitKey(userId, "");
  return Object.keys(store)
    .filter((key) => key.startsWith(mine))
    .map((key) => key.slice(mine.length));
}

/** Questions open on this page: their own screen sends what they kept. */
export const openSubmitScreens = new Set<string>();

/** `givenAt`: when the learner submitted it, by this device's clock. */
type KeptSubmit = SubmitCodingRequest & { givenAt?: number };

const readKeptSubmit = (
  userId: string | null | undefined,
  assignmentId: string,
) => (userId ? readJson<KeptSubmit>(submitKey(userId, assignmentId)) : null);

export function readPendingSubmit(
  userId: string | null | undefined,
  assignmentId: string,
): SubmitCodingRequest | null {
  const kept = readKeptSubmit(userId, assignmentId);
  if (!kept) return null;
  const { givenAt: _, ...payload } = kept;
  return payload;
}

export const pendingSubmitGivenAt = (
  userId: string | null | undefined,
  assignmentId: string,
) => readKeptSubmit(userId, assignmentId)?.givenAt;

export function writePendingSubmit(
  userId: string | null | undefined,
  assignmentId: string,
  payload: SubmitCodingRequest | null,
) {
  if (!userId) return;
  const kept = readPendingSubmit(userId, assignmentId);
  try {
    if (payload)
      storage()?.setItem(
        submitKey(userId, assignmentId),
        JSON.stringify({
          ...payload,
          // Written again on every retry: the time stays the first one's.
          givenAt:
            kept && sameSubmit(kept, payload)
              ? pendingSubmitGivenAt(userId, assignmentId)
              : Date.now(),
        } satisfies KeptSubmit),
      );
    else storage()?.removeItem(submitKey(userId, assignmentId));
  } catch {
    /* kept in memory only */
  }
}

/**
 * Whether two submits are the same one. By attempt id; a submit without an id
 * (sent to an older server) is the same only when its content is identical,
 * so an answer to one such submit never clears a newer one's saved copy.
 */
export function sameSubmit(a: SubmitCodingRequest, b: SubmitCodingRequest) {
  return a.attemptId
    ? a.attemptId === b.attemptId
    : !b.attemptId && JSON.stringify(a) === JSON.stringify(b);
}

/**
 * A submit saved before submits were tied to an account: no one can be shown
 * to own it, so it is dropped, never sent. The learner's code draft is a
 * separate entry and is not touched; they submit again from it.
 */
export function dropUnownedPendingSubmit(assignmentId: string) {
  try {
    storage()?.removeItem(SUBMIT_PREFIX + assignmentId);
  } catch {
    /* nothing to drop */
  }
}

export function readOpenedHints(key: string | null): string[] {
  const hints = key && readJson<string[]>(HINTS_PREFIX + key);
  return Array.isArray(hints) ? hints : [];
}

export function writeOpenedHints(key: string | null, hintIds: string[]) {
  if (!key) return;
  try {
    storage()?.setItem(HINTS_PREFIX + key, JSON.stringify(hintIds));
  } catch {
    /* kept for this visit only */
  }
}

const TIMER_PREFIX = "veolms:coding-timer:";

/**
 * The question's timer on this device: the seconds it has counted, whether
 * it was running when last saved, whether it is hidden. Time while the page
 * was closed is never counted: a running timer goes on from its saved
 * seconds when the question opens again.
 */
export interface DeviceTimer {
  /**
   * When it was last saved while running (epoch ms); null while paused or
   * not started. Saved records before 24 Nov 2026 hold when it started.
   */
  startedAt: number | null;
  /** Seconds counted, up to `startedAt`. */
  elapsed: number;
  hidden: boolean;
  /**
   * False until the learner starts (types, runs, or presses Start).
   * Missing in older records, which were all started.
   */
  started?: boolean;
  /** Started again by the learner after the question was solved. */
  again?: boolean;
}

export function readTimer(key: string | null): DeviceTimer | null {
  const timer = key && readJson<DeviceTimer>(TIMER_PREFIX + key);
  return timer &&
    typeof timer.elapsed === "number" &&
    Number.isFinite(timer.elapsed) &&
    timer.elapsed >= 0
    ? timer
    : null;
}

export function writeTimer(key: string | null, timer: DeviceTimer | null) {
  if (!key) return;
  try {
    if (timer) storage()?.setItem(TIMER_PREFIX + key, JSON.stringify(timer));
    else storage()?.removeItem(TIMER_PREFIX + key);
  } catch {
    /* kept for this visit only */
  }
}
