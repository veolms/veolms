import {
  canUseElementFullscreen,
  enterPageFullscreen,
  exitPageFullscreen,
  isPageFullscreenTurned,
  lockLandscapeWithRetry,
  PAGE_FULLSCREEN_CHANGE_EVENT,
} from "@veolms/video-player";
import { useCallback, useEffect, useRef, useState } from "react";

/** What put the viewer full screen. */
type EnteredBy = "button" | "tap";

const orientation = () =>
  screen.orientation as
    | (ScreenOrientation & {
        lock?: (to: "landscape" | "portrait") => Promise<void>;
      })
    | undefined;
const isUpright = () => window.innerHeight > window.innerWidth;
const unlockTurning = () => {
  try {
    orientation()?.unlock?.();
  } catch {
    // Not a phone that can hold its screen.
  }
};

/**
 * Full screen for the chat's viewer on a phone, controls and all (the
 * player's own full screen would show the video alone). The page is put full
 * screen, not the viewer: a browser gives the element itself no quarter turn.
 *
 * - "tap": only the browser's bars go: on a phone held sideways, and with the
 *   buttons of an upright photo. A browser allows it with a touch, not by
 *   turning alone.
 * - "button": the full screen button of an upright phone. The screen turns
 *   sideways; where a page cannot turn it (an iPhone), the viewer itself gets
 *   a quarter turn.
 */
export function useViewerFullscreen(root: HTMLElement | null) {
  const [turned, setTurned] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [enteredBy, setEnteredBy] = useState<EnteredBy | null>(null);
  /** The browser's full screen is ours to end (the app has one of its own). */
  const ours = useRef(false);
  const wanted = useRef<EnteredBy | null>(null);

  const leave = useCallback(() => {
    wanted.current = null;
    setEnteredBy(null);
    unlockTurning();
    exitPageFullscreen(root);
    if (ours.current && document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
    }
    ours.current = false;
  }, [root]);

  const enter = useCallback(
    async (by: EnteredBy) => {
      if (wanted.current === "button") return;
      wanted.current = by;
      setEnteredBy(by);
      const page = document.documentElement;
      if (!document.fullscreenElement && canUseElementFullscreen(page)) {
        try {
          await page.requestFullscreen({ navigationUI: "hide" });
          ours.current = true;
          // Closed or turned upright before the browser was ready.
          if (wanted.current === null) leave();
        } catch {
          // Refused: the quarter turn below still fills the page.
        }
      }
      if (by === "tap" || wanted.current !== by) return;
      const screenLock = orientation();
      const holds =
        typeof screenLock?.lock === "function" &&
        (await lockLandscapeWithRetry(
          () => screenLock.lock!("landscape"),
          unlockTurning,
          () => wanted.current === by,
          { attempts: 2 },
        ));
      if (holds || !root || wanted.current !== by || !isUpright()) return;
      enterPageFullscreen(root, {
        turnWhenUpright: true,
        contentLandscape: () => true,
        onExitRequest: leave,
      });
    },
    [leave, root],
  );

  /** While the screen is locked it does not turn either, where it can. */
  const held = useRef(false);
  const holdTurning = useCallback((hold: boolean) => {
    held.current = hold;
    if (hold) {
      void orientation()
        ?.lock?.(isUpright() ? "portrait" : "landscape")
        .catch(() => undefined);
    } else if (wanted.current !== "button") unlockTurning();
  }, []);

  useEffect(() => {
    const sync = () => {
      const inBrowser = Boolean(document.fullscreenElement);
      // The phone left it by itself (its Back, a swipe from the edge).
      if (!inBrowser && ours.current) leave();
      // Locked with the very touch that filled the screen: a browser holds
      // the turning only once it is full.
      if (inBrowser && held.current) holdTurning(true);
      setTurned(isPageFullscreenTurned());
      setFullscreen(inBrowser);
    };
    sync();
    document.addEventListener("fullscreenchange", sync);
    document.addEventListener(PAGE_FULLSCREEN_CHANGE_EVENT, sync);
    return () => {
      document.removeEventListener("fullscreenchange", sync);
      document.removeEventListener(PAGE_FULLSCREEN_CHANGE_EVENT, sync);
    };
  }, [holdTurning, leave]);
  // Closed while full screen: the page comes back as it was.
  useEffect(
    () => () => {
      if (wanted.current) leave();
      else if (held.current) unlockTurning();
    },
    [leave],
  );

  return { turned, fullscreen, enteredBy, enter, leave, holdTurning };
}

export type ViewerFullscreen = ReturnType<typeof useViewerFullscreen>;
