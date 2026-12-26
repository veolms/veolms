import { useSyncExternalStore } from "react";

/**
 * Whether pages are showing what this device kept, for want of a network.
 * `navigator.onLine` can say there is one when nothing gets through, so an
 * answer given from the device counts too, until the server is heard again.
 */

let cutOff = false;
const listeners = new Set<() => void>();

function set(next: boolean): void {
  if (cutOff === next) return;
  cutOff = next;
  for (const listener of listeners) listener();
}

export const noteAnsweredFromDevice = () => set(true);
export const noteServerAnswered = () => set(false);

export function isOfflineNow(): boolean {
  if (typeof window === "undefined") return false;
  return !navigator.onLine || cutOff;
}

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  window.addEventListener("online", noteServerAnswered);
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
}

/** `isOfflineNow`, live. The server, and hydration, say online. */
export function useIsOffline(): boolean {
  return useSyncExternalStore(subscribe, isOfflineNow, () => false);
}
