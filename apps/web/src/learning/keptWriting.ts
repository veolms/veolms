import { useCallback, useSyncExternalStore } from "react";
import { useCurrentUser } from "../services/auth";
import { accountScopedStorageKey } from "../store/accountScopedStorage";

/*
 * Words being written that are not saved yet: an edit of a post, a note or a
 * reply. Kept for the tab, so another lesson or a closed panel does not lose
 * them, and marked on screen so the next-lesson countdown waits for them.
 * Kept under the account: the next person on this tab never sees them.
 */

/** Put on a box that holds unsaved words. */
export const UNSAVED_WRITING_SELECTOR = "[data-unsaved-writing]";

export const isKeptText = (value: unknown): value is string =>
  typeof value === "string";

// The one copy every box on the page reads, so words written to a key late (an
// edit the server refused) show in whichever box holds that key by now, and
// only there. It also stands in when browser storage is unavailable.
const kept = new Map<string, unknown>();
const listeners = new Set<() => void>();

/** Calls `listener` after every write; returns how to stop. */
export function subscribeKept(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function readKept<T>(
  key: string,
  isValid: (value: unknown) => value is T,
): T | null {
  if (typeof window === "undefined") return null;
  if (!kept.has(key)) {
    // Checked once, as it comes from storage: a long note takes a while.
    let stored: unknown = null;
    try {
      stored = JSON.parse(window.sessionStorage.getItem(key) ?? "null");
    } catch {
      // Unreadable is as good as nothing kept.
    }
    kept.set(key, isValid(stored) ? stored : null);
  }
  return kept.get(key) as T | null;
}

/** Returns whether it will survive a reload. */
export function writeKept(key: string, value: unknown): boolean {
  kept.set(key, value);
  let stored = true;
  try {
    if (value === null) window.sessionStorage.removeItem(key);
    else window.sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // The words stay in memory when browser storage is unavailable.
    stored = false;
  }
  listeners.forEach((listener) => listener());
  return stored;
}

/** The signed-in account's own key for `key`. */
export function useAccountKey(key: string): string {
  const { data: user } = useCurrentUser();
  return accountScopedStorageKey(user?.id ?? "guest", key);
}

/** State that is null until something is being written. */
export function useKeptWriting<T>(
  name: string,
  isValid: (value: unknown) => value is T,
) {
  const key = useAccountKey(name);
  const value = useSyncExternalStore(
    subscribeKept,
    () => readKept(key, isValid),
    // The server's render cannot see the tab's storage.
    () => null,
  );

  const set = useCallback(
    (next: T | null | ((current: T | null) => T | null)) =>
      writeKept(
        key,
        typeof next === "function"
          ? (next as (current: T | null) => T | null)(readKept(key, isValid))
          : next,
      ),
    [key, isValid],
  );

  /**
   * Puts words the server refused back, for the account that sent them and
   * also after the box has gone. Newer words stay and are returned.
   */
  const putBack = useCallback(
    (refused: T): T | null => {
      const newer = readKept(key, isValid);
      if (newer === null) writeKept(key, refused);
      return newer;
    },
    [key, isValid],
  );

  return [value, set, putBack] as const;
}
