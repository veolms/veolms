import { useEffect } from "react";

import { noteNewBuild } from "../../lib/chunk-reload";

/** How often an open lesson tab asks whether its player is still current. */
const CHECK_EVERY_MS = 20 * 60_000;

/**
 * This module's own file. After a deploy that changed it, the site's player
 * is another file: the tab runs a player that is no longer the current one.
 */
const OWN_FILE = import.meta.url;

/**
 * The build writes the name of this module's file here (see
 * playerBuildMarkPlugin). Asked first: a site that keeps the files of
 * earlier builds still answers for the old one.
 */
const BUILD_MARK = "/player-build.txt";

let stale = false;
let checking: Promise<void> | null = null;

async function playerIsStale(): Promise<boolean> {
  const mark = await fetch(BUILD_MARK, { cache: "no-store" });
  if (mark.ok) {
    const current = (await mark.text()).trim();
    // Anything else is a page served for a file that is not there.
    if (current.startsWith("/assets/")) {
      return current !== new URL(OWN_FILE).pathname;
    }
  }
  const own = await fetch(OWN_FILE, { method: "HEAD", cache: "no-store" });
  return own.status === 404;
}

function checkForNewPlayer(): void {
  if (stale || checking || typeof window === "undefined") return;
  if (!/^https?:/u.test(OWN_FILE) || !/\/assets\//u.test(OWN_FILE)) {
    // A development server or a test: files are not hashed there.
    return;
  }
  checking = playerIsStale()
    .then((gone) => {
      if (!gone) return;
      stale = true;
      noteNewBuild();
    })
    .catch(() => {
      // Offline or a blip: nothing is known, nothing is done.
    })
    .finally(() => {
      checking = null;
    });
}

/**
 * Brings a lesson tab left open across a deploy onto the new player.
 *
 * Learners keep a lesson open for hours. A fix to the player reached none
 * of them until they reloaded: on the evening of 15 Nov, 144 of the 244
 * segment downloads cut since that day's release were still cut at the old
 * 4 s limit, by tabs opened before it. The tab looks every 20 minutes (and
 * when it comes back into view) whether its player file is still the
 * site's; once it is not, the new build is taken at the next harmless
 * moment: a change of page with no lesson open (chunk-reload.ts). Never
 * while a lesson is open, playing or paused, and never on coming back to it.
 */
export function usePlayerBuildRefresh(): void {
  useEffect(() => {
    if (typeof window === "undefined") return;
    checkForNewPlayer();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") checkForNewPlayer();
    }, CHECK_EVERY_MS);
    const onVisibility = () => {
      if (document.visibilityState === "visible") checkForNewPlayer();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);
}
