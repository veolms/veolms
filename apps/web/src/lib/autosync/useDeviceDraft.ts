import { useCallback, useLayoutEffect, useReducer, useRef } from "react";

import { authStore, useAuthStore } from "../../store/auth.store";
import { getAutosyncDraftKey } from "./keys";
import {
  pruneAutosyncDrafts,
  readAutosyncDraft,
  readAutosyncDraftSync,
  removeAutosyncDraft,
  saveAutosyncDraft,
} from "./storage";
import type { AutosyncKey } from "./types";

export const DEVICE_DRAFT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** Marks these drafts' scope, so old ones can be found and deleted. */
const SCOPE = "device~";
const UNTOUCHED = Symbol("untouched");

/** One account's copy: another account on this browser never reads it. */
const accountKey = (key: AutosyncKey, userId: string): AutosyncKey => ({
  ...key,
  scope: `${SCOPE}${key.scope}~${userId}`,
});

/** Deletes a kept value from outside its screen (after it was sent). */
export function forgetDeviceDraft(key: AutosyncKey): void {
  const userId = authStore.getState().user?.id;
  if (userId) removeAutosyncDraft(accountKey(key, userId));
}

/**
 * Whether what was stored still has the fields the screen reads. A value an
 * older version stored is dropped rather than crashing a screen.
 */
function sameShape(stored: unknown, like: unknown): boolean {
  if (like === null || like === undefined) return true;
  if (Array.isArray(like)) {
    return (
      Array.isArray(stored) &&
      (like.length === 0 ||
        stored.every((item) => item !== null && typeof item === typeof like[0]))
    );
  }
  if (typeof like === "object") {
    return (
      typeof stored === "object" &&
      stored !== null &&
      !Array.isArray(stored) &&
      Object.entries(like).every(([name, value]) =>
        sameShape((stored as Record<string, unknown>)[name], value),
      )
    );
  }
  return typeof stored === typeof like;
}

const jsonEqual = (left: unknown, right: unknown) =>
  JSON.stringify(left) === JSON.stringify(right);

interface Held<T> {
  /** Null: nothing is read or written (switched off, or nobody signed in). */
  key: AutosyncKey | null;
  id: string | null;
  value: T | typeof UNTOUCHED;
  /** A copy is on the device. */
  isKept: boolean;
  /** That copy was put back on opening. */
  restored: boolean;
  isRestoring: boolean;
  version: number;
}

let pruned = false;

/**
 * A form's value kept on this device with no server copy of its own: for
 * forms the API gets only when a button is pressed. Each change is written
 * at once, and `forget` deletes it once the server has it.
 */
export function useDeviceDraft<T>({
  key,
  initialValue,
  enabled = true,
  isEqual = jsonEqual,
  accept,
}: {
  key: AutosyncKey;
  /** What the form holds with nothing typed. */
  initialValue: T;
  enabled?: boolean;
  isEqual?: (left: T, right: T) => boolean;
  /**
   * Whether a stored value can be used. Left out: it must have the fields
   * the initial value has. Give it where a field's shape can change.
   */
  accept?: (stored: T) => boolean;
}) {
  const userId = useAuthStore((state) => state.user?.id ?? null);
  const storedKey = enabled && userId ? accountKey(key, userId) : null;
  const id = storedKey ? getAutosyncDraftKey(storedKey) : null;
  const options = useRef({ initialValue, isEqual, accept });
  options.current = { initialValue, isEqual, accept };

  const fresh = (value: T | typeof UNTOUCHED): Held<T> => ({
    key: storedKey,
    id,
    value,
    isKept: false,
    restored: false,
    isRestoring: id !== null,
    version: value === UNTOUCHED ? 0 : 1,
  });
  const held = useRef<Held<T> | null>(null);
  if (!held.current) held.current = fresh(UNTOUCHED);
  else if (held.current.id !== id) {
    // Another key starts over. What was typed before there was a key stays.
    held.current = fresh(
      held.current.id === null ? held.current.value : UNTOUCHED,
    );
  }
  const [, render] = useReducer((count: number) => count + 1, 0);

  useLayoutEffect(() => {
    const now = held.current!;
    if (!now.key) return;
    if (!pruned) {
      pruned = true;
      pruneAutosyncDrafts(SCOPE, DEVICE_DRAFT_MAX_AGE_MS);
    }
    const { key: opened, version } = now;
    const apply = (draft: ReturnType<typeof readAutosyncDraftSync<T>>) => {
      const current = held.current!;
      if (current.id !== now.id) return;
      // Typed meanwhile: that is newer than what was stored.
      if (current.version !== version || version > 0) {
        held.current = { ...current, isRestoring: false };
        render();
        return;
      }
      const { initialValue, isEqual, accept } = options.current;
      const usable =
        draft !== null &&
        Date.now() - draft.updatedAt <= DEVICE_DRAFT_MAX_AGE_MS &&
        (accept ? accept(draft.value) : sameShape(draft.value, initialValue)) &&
        !isEqual(draft.value, initialValue);
      if (draft && !usable) removeAutosyncDraft(opened);
      held.current = {
        ...current,
        value: usable ? draft.value : current.value,
        isKept: usable,
        restored: usable,
        isRestoring: false,
      };
      render();
    };
    const local = readAutosyncDraftSync<T>(opened);
    if (local) apply(local);
    else void readAutosyncDraft<T>(opened).then(apply);
  }, [id]);

  const setValue = useCallback((next: T | ((current: T) => T)) => {
    const current = held.current!;
    const { initialValue, isEqual } = options.current;
    const value =
      typeof next === "function"
        ? (next as (current: T) => T)(
            current.value === UNTOUCHED ? initialValue : current.value,
          )
        : next;
    const isKept = current.key !== null && !isEqual(value, initialValue);
    if (current.key) {
      if (isKept) saveAutosyncDraft(current.key, value);
      else removeAutosyncDraft(current.key);
    }
    held.current = {
      ...current,
      value,
      isKept,
      isRestoring: false,
      version: current.version + 1,
    };
    render();
  }, []);

  /** Deletes the stored copy; what is on screen stays. */
  const forget = useCallback(() => {
    const current = held.current!;
    if (current.key) removeAutosyncDraft(current.key);
    held.current = {
      ...current,
      isKept: false,
      restored: false,
      isRestoring: false,
      version: current.version + 1,
    };
    render();
  }, []);

  /** Deletes the stored copy and goes back to the initial value. */
  const startOver = useCallback(() => {
    forget();
    held.current = { ...held.current!, value: UNTOUCHED };
  }, [forget]);

  const current = held.current;
  return {
    value: current.value === UNTOUCHED ? initialValue : current.value,
    setValue,
    forget,
    startOver,
    isKept: current.isKept,
    restored: current.restored,
    isRestoring: current.isRestoring,
  };
}
