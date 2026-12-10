import { useCallback, useState, useSyncExternalStore } from "react";
import type { LessonPartKind } from "./partIdentity";

export type RailState = "open" | "icons";
export type PanelState = "open" | "closed";
export type ListState = "open" | "strip" | "closed";

export const RAIL_STATES: readonly RailState[] = ["open", "icons"];

/** The rail's width from 1024px (below that it is a menu in the top bar). */
export const RAIL_WIDTH_PX: Record<RailState, number> = {
  open: 232,
  icons: 64,
};

/** Where the Edit lesson page remembers how its rail, panels and lists sit. */
export const LESSON_EDIT_STORAGE = {
  rail: "veolms-lesson-edit-rail",
  panel: (part: LessonPartKind) => `veolms-lesson-edit-panel-${part}`,
  list: (part: LessonPartKind) => `veolms-lesson-edit-list-${part}`,
} as const;

const listeners = new Set<() => void>();

/**
 * What was set in this tab while the browser refused to store it (storage
 * blocked or full), so the toggles still work until the page is left.
 */
const unstored = new Map<string, string>();

function notify() {
  for (const listener of listeners) listener();
}

function onStorage(event: StorageEvent) {
  // Another tab wrote: its value wins over one this tab could not store.
  if (event.key === null) unstored.clear();
  else unstored.delete(event.key);
  notify();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener("storage", onStorage);
  };
}

function read(key: string): string | null {
  const kept = unstored.get(key);
  if (kept !== undefined) return kept;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
    unstored.delete(key);
  } catch {
    unstored.set(key, value);
  }
  notify();
}

/**
 * A layout choice kept in localStorage and shared by every tab: an unknown
 * value, or a browser that refuses storage, gives `fallback`.
 * `forceOnLoad` is the value used until the first set (a narrow window
 * opening a panel closed, whatever was remembered).
 */
export function useStoredLayoutState<T extends string>(
  key: string,
  allowed: readonly T[],
  fallback: T,
  options?: { forceOnLoad?: T },
): [T, (next: T) => void] {
  // The keys set since the page opened: `forceOnLoad` no longer applies to
  // them. Kept per key, so a page that changes the key (one panel state per
  // part) forces each part's value until that part is set.
  const [setKeys, setSetKeys] = useState<ReadonlySet<string>>(() => new Set());
  const forced = setKeys.has(key) ? undefined : options?.forceOnLoad;
  const stored = useSyncExternalStore(
    subscribe,
    () => read(key),
    () => null,
  );
  const remembered = allowed.find((value) => value === stored) ?? fallback;
  const set = useCallback(
    (next: T) => {
      setSetKeys((keys) => (keys.has(key) ? keys : new Set(keys).add(key)));
      write(key, next);
    },
    [key],
  );
  return [forced ?? remembered, set];
}
