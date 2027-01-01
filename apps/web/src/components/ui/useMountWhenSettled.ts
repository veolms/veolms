import { startTransition, useEffect, useState } from "react";

import { runWhenUntouched } from "../../lib/scheduleWarmUp";

/** The page's own work comes first: nothing is built before this. */
const AFTER_OPENING_MS = 2500;
/** At the latest, even on a page that is never idle. */
const IDLE_TIMEOUT_MS = 4000;

/**
 * True once the page has settled: a moment after it opened, when the
 * browser is idle and nothing is being touched. A lesson page's drawer took a
 * slow phone over a second to build, and "idle" also comes between two
 * swipes: the visitor's first scroll stood still for it.
 *
 * For what is worth building ahead of a tap (a sheet's
 * contents, see DrawerContent's `keepMounted`) but not at the cost of the
 * page's opening. The change is a transition, so React builds it in short
 * slices that a tap or a frame can come between.
 */
export function useMountWhenSettled(enabled: boolean): boolean {
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (!enabled || settled) return undefined;
    let idle = 0;
    let cancelBuild = () => {};
    const settle = () => {
      cancelBuild = runWhenUntouched(() =>
        startTransition(() => setSettled(true)),
      );
    };
    const timer = window.setTimeout(() => {
      if (typeof window.requestIdleCallback === "function") {
        idle = window.requestIdleCallback(settle, {
          timeout: IDLE_TIMEOUT_MS,
        });
      } else {
        settle();
      }
    }, AFTER_OPENING_MS);
    return () => {
      window.clearTimeout(timer);
      cancelBuild();
      if (idle && typeof window.cancelIdleCallback === "function") {
        window.cancelIdleCallback(idle);
      }
    };
  }, [enabled, settled]);
  return enabled && settled;
}
