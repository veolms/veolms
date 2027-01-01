import { useSyncExternalStore } from "react";

/**
 * Whether the phone's bottom bar is out of sight (it goes as the page is
 * scrolled down and comes back as it is scrolled up).
 *
 * Kept outside React, read by what moves with the bar: as state of the
 * shell, each turn of a scroll had the whole page rendered again, the menu
 * beside it, its lists and the lesson included.
 */
let hidden = false;
const listeners = new Set<() => void>();

export function setMobileBottomNavHidden(next: boolean) {
  if (next === hidden) return;
  hidden = next;
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const isHidden = () => hidden;
const isHiddenAtFirst = () => false;

export function useMobileBottomNavHidden(): boolean {
  return useSyncExternalStore(subscribe, isHidden, isHiddenAtFirst);
}
