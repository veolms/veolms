import { useCallback, useEffect, useState } from "react";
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

export function readKept<T>(
  key: string,
  isValid: (value: unknown) => value is T,
): T | null {
  if (typeof window === "undefined") return null;
  try {
    const value: unknown = JSON.parse(
      window.sessionStorage.getItem(key) ?? "null",
    );
    return isValid(value) ? value : null;
  } catch {
    return null;
  }
}

export function writeKept(key: string, value: unknown) {
  try {
    if (value === null) window.sessionStorage.removeItem(key);
    else window.sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // The words stay in memory when browser storage is unavailable.
  }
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
  // Read after mounting: the server's render cannot see the tab's storage.
  const [value, setValue] = useState<T | null>(null);
  useEffect(() => {
    setValue(readKept(key, isValid));
  }, [key, isValid]);

  const set = useCallback(
    (next: T | null | ((current: T | null) => T | null)) => {
      setValue((current) => {
        const resolved =
          typeof next === "function"
            ? (next as (current: T | null) => T | null)(current)
            : next;
        writeKept(key, resolved);
        return resolved;
      });
    },
    [key],
  );

  /** Puts words the server refused back, also after the box has gone. */
  const putBack = useCallback(
    (refused: T) => {
      if (readKept(key, isValid) === null) writeKept(key, refused);
      set((current) => current ?? refused);
    },
    [key, isValid, set],
  );

  return [value, set, putBack] as const;
}
