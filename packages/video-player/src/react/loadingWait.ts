import { useEffect, useLayoutEffect, useState } from "react";

/**
 * A loader comes only once a wait has lasted this long (YouTube shows its own
 * after about 0.5 s), so a video that is ready at once never flashes one.
 */
export const LOADER_DELAY_MS = 500;

/** A loader gone this recently was drawing the same wait as the next one. */
const HANDOVER_MS = 300;

let handedOver: { startedAt: number; at: number } | null = null;

/**
 * When the wait a loader is about to draw began. One wait can be drawn by
 * several loaders in turn (a page's waiting surface, then the player's own):
 * they count it from its start, so the loader neither waits afresh at each
 * hand-over nor goes out between them.
 */
export function loaderWaitStart(now = performance.now()): number {
  return handedOver && now - handedOver.at <= HANDOVER_MS
    ? handedOver.startedAt
    : now;
}

/** A loader goes away while the wait that began at `startedAt` may go on. */
export function handOverLoaderWait(
  startedAt: number,
  now = performance.now(),
): void {
  handedOver = { startedAt, at: now };
}

/** How long until the loader of a wait that began at `startedAt` is due. */
export function loaderDelayLeft(
  startedAt: number,
  delay = LOADER_DELAY_MS,
  now = performance.now(),
): number {
  return Math.max(0, startedAt + delay - now);
}

/**
 * For a loader that is drawn for as long as its owner is waiting: true once
 * the wait is old enough for it to be seen.
 */
export function useLoaderDue(): boolean {
  const [startedAt] = useState(() => loaderWaitStart());
  const [due, setDue] = useState(() => loaderDelayLeft(startedAt) === 0);
  useEffect(() => {
    if (due) return undefined;
    const timer = window.setTimeout(
      () => setDue(true),
      loaderDelayLeft(startedAt),
    );
    return () => window.clearTimeout(timer);
  }, [due, startedAt]);
  useLayoutEffect(() => () => handOverLoaderWait(startedAt), [startedAt]);
  return due;
}
