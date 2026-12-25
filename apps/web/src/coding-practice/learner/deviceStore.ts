import type { CodingFile, SubmitCodingRequest } from "@veolms/contracts";

/**
 * What the device keeps for coding lessons: the code being written (saved
 * on every change, so a crash or a closed tab loses nothing), a submit that
 * could not reach the server, and which hints were opened. Capped so many
 * lessons never fill the browser's storage: the 30 most recent drafts and
 * about 1 MB in all, oldest dropped first.
 */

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
  /** Read from a copy that names no account; see `readDeviceDraft`. */
  unowned?: true;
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

function readDraft(id: string): DeviceDraft | null {
  const draft = readJson<DeviceDraft>(DRAFT_PREFIX + id);
  return draft && Array.isArray(draft.files) ? draft : null;
}

/** Drafts are kept per account; a shared computer has several learners. */
const draftId = (userId: string, assignmentId: string) =>
  `${userId}:${assignmentId}`;

/**
 * The account's own draft. A copy kept before drafts had an account is shown
 * only when it last saw exactly the account's server copy (`serverAt`, to the
 * millisecond). That makes another learner's very unlikely but proves nothing,
 * so it comes back `unowned`, and it is only read here: it stays where it is
 * until newer drafts push it out.
 */
export function readDeviceDraft(
  userId: string | null | undefined,
  assignmentId: string,
  serverAt: number,
): DeviceDraft | null {
  if (!userId) return null;
  const own = readDraft(draftId(userId, assignmentId));
  if (own) return own;
  const old = readDraft(assignmentId);
  if (!old || !serverAt || old.serverAt !== serverAt) return null;
  return { ...old, unowned: true };
}

export function writeDeviceDraft(
  userId: string | null | undefined,
  assignmentId: string,
  draft: DeviceDraft,
) {
  if (!userId) return;
  const id = draftId(userId, assignmentId);
  const store = storage();
  if (!store) return;
  const text = JSON.stringify(draft);
  let index = readIndex().filter((entry) => entry.id !== id);
  index.unshift({ id: id, size: text.length });
  const removed: [key: string, text: string][] = [];
  const drop = (entry: IndexEntry) => {
    const key = DRAFT_PREFIX + entry.id;
    const old = store.getItem(key);
    if (old !== null) removed.push([key, old]);
    store.removeItem(key);
  };
  // Storage that throws must not fail the save this follows.
  try {
    // Oldest out first, by count and by size.
    let total = index.reduce((sum, entry) => sum + entry.size, 0);
    while (
      index.length > MAX_DRAFTS ||
      (total > MAX_TOTAL_CHARS && index.length > 1)
    ) {
      const dropped = index.pop()!;
      total -= dropped.size;
      drop(dropped);
    }
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        store.setItem(DRAFT_PREFIX + id, text);
        writeIndex(index);
        return;
      } catch {
        // Quota: drop the oldest other draft and try again.
        const dropped = index.length > 1 ? index.pop() : undefined;
        if (!dropped) break;
        drop(dropped);
      }
    }
  } catch {
    /* storage is blocked: undone below as far as it lets us */
  }
  // Not stored after all: nothing had to make room for it.
  try {
    for (const [key, old] of removed) store.setItem(key, old);
  } catch {
    /* storage is blocked by now */
  }
}

/**
 * A submit the server has not confirmed; sent again when the lesson opens.
 * Kept per account, so on a shared computer one learner's code is never sent
 * as another's. Nothing is read or kept without a known account.
 */
const submitKey = (userId: string, assignmentId: string) =>
  `${SUBMIT_PREFIX}${userId}:${assignmentId}`;

export function readPendingSubmit(
  userId: string | null | undefined,
  assignmentId: string,
) {
  return userId
    ? readJson<SubmitCodingRequest>(submitKey(userId, assignmentId))
    : null;
}

export function writePendingSubmit(
  userId: string | null | undefined,
  assignmentId: string,
  payload: SubmitCodingRequest | null,
) {
  if (!userId) return;
  try {
    if (payload)
      storage()?.setItem(
        submitKey(userId, assignmentId),
        JSON.stringify(payload),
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

export function readOpenedHints(assignmentId: string): string[] {
  const hints = readJson<string[]>(HINTS_PREFIX + assignmentId);
  return Array.isArray(hints) ? hints : [];
}

export function writeOpenedHints(assignmentId: string, hintIds: string[]) {
  try {
    storage()?.setItem(HINTS_PREFIX + assignmentId, JSON.stringify(hintIds));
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

export function readTimer(assignmentId: string): DeviceTimer | null {
  const timer = readJson<DeviceTimer>(TIMER_PREFIX + assignmentId);
  return timer &&
    typeof timer.elapsed === "number" &&
    Number.isFinite(timer.elapsed) &&
    timer.elapsed >= 0
    ? timer
    : null;
}

export function writeTimer(assignmentId: string, timer: DeviceTimer | null) {
  try {
    if (timer)
      storage()?.setItem(TIMER_PREFIX + assignmentId, JSON.stringify(timer));
    else storage()?.removeItem(TIMER_PREFIX + assignmentId);
  } catch {
    /* kept for this visit only */
  }
}
