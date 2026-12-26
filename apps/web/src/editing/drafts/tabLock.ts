/**
 * Which tab wrote a kept record, and whether that tab is still open.
 *
 * Each page load gets its own id and holds a Web Lock named after it until
 * the page goes away (closed, crashed or reloaded: the browser lets go of
 * the lock then). A record whose tab still holds its lock belongs to a tab
 * that is still open, and is left alone.
 */

const TAB_LOCK_PREFIX = "veolms-editor-tab:";
const PAGE_LOCK_PREFIX = "veolms-editor-page:";

const newId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

/** This page load's id. */
export const tabId: string = newId();

const locks = (): LockManager | null =>
  typeof navigator !== "undefined" && navigator.locks ? navigator.locks : null;

/**
 * Takes a lock (`held`: whether it was got) and keeps it until the page goes
 * away, or until `release` is called (also before it was got).
 */
function hold(
  name: string,
  ifAvailable: boolean,
): { held: Promise<boolean>; release: () => void } {
  let released = false;
  let end: (() => void) | null = null;
  const release = () => {
    released = true;
    end?.();
  };
  const manager = locks();
  if (!manager) return { held: Promise.resolve(true), release };
  const held = new Promise<boolean>((resolve) => {
    manager
      .request(name, { ifAvailable }, (lock) => {
        if (!lock) {
          resolve(false);
          return undefined;
        }
        resolve(true);
        return new Promise<void>((done) => {
          end = done;
          if (released) done();
        });
      })
      .catch(() => resolve(true));
  });
  return { held, release };
}

/**
 * Runs `work` while no other tab is in its own `work` under this name. A tab
 * that goes away in the middle lets the next one in.
 */
export async function oneTabAtATime(
  name: string,
  work: () => Promise<void>,
): Promise<void> {
  const { held, release } = hold(name, false);
  await held;
  try {
    await work();
  } finally {
    release();
  }
}

let tabLockHeld: Promise<boolean> | null = null;

/** Takes this tab's own lock (once). */
export function holdTabLock(): Promise<boolean> {
  tabLockHeld ??= hold(TAB_LOCK_PREFIX + tabId, false).held;
  return tabLockHeld;
}

/** A copy set aside from a tab's record has that tab's id plus this. */
export const EARLIER_SUFFIX = ":earlier";

/** The tab a record belongs to: a set-aside copy belongs to the tab that set it aside. */
export const ownerTab = (id: string): string =>
  id.endsWith(EARLIER_SUFFIX) ? id.slice(0, -EARLIER_SUFFIX.length) : id;

/** Whether the tab with this id is still open. */
export async function isTabAlive(recordTab: string): Promise<boolean> {
  const id = ownerTab(recordTab);
  if (id === tabId) return true;
  const manager = locks();
  // Without Web Locks no other tab can be told apart: treat them as gone,
  // so their kept work is offered rather than lost.
  if (!manager) return false;
  try {
    const state = await manager.query();
    const name = TAB_LOCK_PREFIX + id;
    return (state.held ?? []).some((lock) => lock.name === name);
  } catch {
    return false;
  }
}

interface PageClaim {
  held: Promise<boolean>;
  release: () => void;
  /** Editors on this page now (the page's provider, more than once while it remounts). */
  users: number;
  letGo: ReturnType<typeof setTimeout> | null;
}
const claimed = new Map<string, PageClaim>();

/**
 * Claims a page (a lesson or a course) for this tab. False when another
 * open tab already has it. Every call is paired with `releasePage`.
 */
export function claimPage(name: string): Promise<boolean> {
  let claim = claimed.get(name);
  if (!claim) {
    claim = {
      ...hold(PAGE_LOCK_PREFIX + name, true),
      users: 0,
      letGo: null,
    };
    claimed.set(name, claim);
  }
  if (claim.letGo) clearTimeout(claim.letGo);
  claim.letGo = null;
  claim.users += 1;
  return claim.held;
}

/**
 * The page's editor has closed: another tab may have the page, and a claim
 * that failed is not remembered for the next visit. Waits a moment, so an
 * editor closing and opening again at once (a remount) keeps its claim.
 */
export function releasePage(name: string): void {
  const claim = claimed.get(name);
  if (!claim || claim.users === 0) return;
  claim.users -= 1;
  if (claim.users > 0) return;
  claim.letGo = setTimeout(() => {
    claimed.delete(name);
    claim.release();
  }, 0);
}
