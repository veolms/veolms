import { useSyncExternalStore } from "react";

import { liveClassPath, liveWindowName, openLiveClass } from "./liveClassLink";

/**
 * Tells the other tabs that this one is on a call. The tab on the call holds
 * a browser lock whose name says which and since when; it goes with the tab,
 * also when that crashes, so no other tab can believe in a call that is over.
 */
const PREFIX = "veo-live-call:";

export interface OnCall {
  sessionId: string;
  since: number;
}

/** For as long as the call lasts; the answer lets go. */
export function holdOnCall(sessionId: string): () => void {
  const stop = new AbortController();
  void navigator.locks
    ?.request(
      `${PREFIX}${sessionId}:${Date.now()}`,
      { signal: stop.signal },
      () =>
        new Promise<void>((release) => {
          stop.signal.addEventListener("abort", () => release());
        }),
    )
    // Let go before it was given.
    .catch(() => undefined);
  return () => stop.abort();
}

let current: OnCall | null = null;
let timer = 0;
const readers = new Set<() => void>();

async function look() {
  if (document.visibilityState === "hidden") return;
  const { held = [] } = await navigator.locks.query();
  const name = held.find((lock) => lock.name?.startsWith(PREFIX))?.name;
  const [sessionId = "", since = ""] =
    name?.slice(PREFIX.length).split(":") ?? [];
  if (
    sessionId === (current?.sessionId ?? "") &&
    Number(since) === (current?.since ?? 0)
  )
    return;
  current = sessionId ? { sessionId, since: Number(since) } : null;
  for (const tell of readers) tell();
}
const check = () => void look().catch(() => undefined);

/** One look for everything on the page that asks. */
function subscribe(tell: () => void) {
  readers.add(tell);
  if (readers.size === 1 && navigator.locks) {
    check();
    // Locks have no event of their own; coming back to this tab looks at once.
    timer = window.setInterval(check, 3000);
    document.addEventListener("visibilitychange", check);
  }
  return () => {
    readers.delete(tell);
    if (readers.size > 0) return;
    window.clearInterval(timer);
    document.removeEventListener("visibilitychange", check);
  };
}

/** The call another tab of this browser is on, if any. */
export function useOnCall(): OnCall | null {
  return useSyncExternalStore(
    subscribe,
    () => current,
    () => null,
  );
}

/** To the tab the call is in, as it is: opening its address would reload it. */
export function backToCall(
  slug: string,
  sessionId: string,
  navigateHere: (path: string) => void,
): void {
  const path = liveClassPath(slug, sessionId);
  const tab = window.open("", liveWindowName(sessionId));
  if (!tab) return openLiveClass(path, navigateHere);
  // A call opened by its link is in a tab this one cannot reach: this is a
  // new, empty one.
  if (tab.location.href === "about:blank") tab.location.replace(path);
  tab.focus();
}
