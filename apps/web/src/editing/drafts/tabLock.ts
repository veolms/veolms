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

/** Holds a lock until the page goes away, or until `release` is called. */
function hold(name: string, ifAvailable: boolean): Promise<boolean> {
  const manager = locks();
  if (!manager) return Promise.resolve(true);
  return new Promise((resolve) => {
    manager
      .request(name, { ifAvailable }, (lock) => {
        if (!lock) {
          resolve(false);
          return undefined;
        }
        resolve(true);
        // Never settles: held for the page's life.
        return new Promise<void>(() => {});
      })
      .catch(() => resolve(true));
  });
}

let tabLockHeld: Promise<boolean> | null = null;

/** Takes this tab's own lock (once). */
export function holdTabLock(): Promise<boolean> {
  tabLockHeld ??= hold(TAB_LOCK_PREFIX + tabId, false);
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

const claimed = new Map<string, Promise<boolean>>();

/**
 * Claims a page (a lesson or a course) for this tab. False when another
 * open tab already has it.
 */
export function claimPage(name: string): Promise<boolean> {
  let claim = claimed.get(name);
  if (!claim) {
    claim = hold(PAGE_LOCK_PREFIX + name, true);
    claimed.set(name, claim);
  }
  return claim;
}
