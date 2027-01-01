import { useEffect, useSyncExternalStore } from "react";

/** How many messages on the page say that it could not be shown. */
let messages = 0;
const listeners = new Set<() => void>();
const add = (count: number) => {
  messages += count;
  for (const listener of listeners) listener();
};

/** Called by a message in a page's place: nothing of it is kept here. */
export function useSaysNothingKept(says: boolean): void {
  useEffect(() => {
    if (!says) return undefined;
    add(1);
    return () => add(-1);
  }, [says]);
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** Whether the page says so: the line about the internet must not differ. */
export const useNothingKept = () =>
  useSyncExternalStore(
    subscribe,
    () => messages > 0,
    () => false,
  );
