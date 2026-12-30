import { useSyncExternalStore } from "react";

/**
 * How far up the page scroll button (`ShellMainFrame`) sits while a page has
 * a bar of its own along the bottom, as a CSS length; `null` without one.
 *
 * Not a custom property on the root: every element inherits from there, so
 * writing it had the whole page styled again.
 */
let clearance: string | null = null;
const listeners = new Set<() => void>();

export function setPageScrollButtonClearance(next: string | null) {
  if (next === clearance) return;
  clearance = next;
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const getClearance = () => clearance;
const getClearanceAtFirst = () => null;

export function usePageScrollButtonClearance(): string | null {
  return useSyncExternalStore(subscribe, getClearance, getClearanceAtFirst);
}
