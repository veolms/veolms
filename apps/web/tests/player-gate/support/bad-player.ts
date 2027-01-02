/**
 * Faults the test puts into the page to prove that the reload cases see
 * them (PLAYER_GATE_BAD_PLAYER). They are what a careless "keep the last
 * picture on screen" would do. They are never part of the player, and a
 * run with one of them must end red.
 */

/** When a still picture goes away again. */
export type StillUntil = "three-seconds" | "next-picture" | "never";

/**
 * Keeps a copy of the last frame over the player from the moment the video
 * has no picture. It goes away again:
 *
 * - "three-seconds": when the video has a picture, three seconds at least
 *   after it came up: through a reload, but also over the next lesson, a
 *   refused lesson and the error message;
 * - "next-picture": as soon as any video has a picture, whatever lesson is
 *   on the page by then. During a reload of the same lesson that is what
 *   is wanted, so case 9 must stay green; a lesson clicked meanwhile, a
 *   refused lesson, a lost access and an error keep the old picture;
 * - "never".
 *
 * Self-contained: the browser gets its source text only.
 */
export function stillPicture(until: StillUntil): void {
  const last = document.createElement("canvas");
  last.width = 320;
  last.height = 180;
  last.style.cssText =
    "position:fixed;z-index:2147483647;pointer-events:none;display:none";
  let drawn = false;
  // 0: the still is not up.
  let heldSince = 0;
  setInterval(() => {
    const root = document.querySelector("[data-video-player-root]");
    const video = root?.querySelector<HTMLVideoElement>(
      "video:not([data-player-standby])",
    );
    const box = root?.getBoundingClientRect();
    if (box && box.width > 0) {
      last.style.left = `${box.left}px`;
      last.style.top = `${box.top}px`;
      last.style.width = `${box.width}px`;
      last.style.height = `${box.height}px`;
    }
    if (!last.isConnected && document.body) document.body.appendChild(last);
    const picture = video && video.readyState >= 2 && video.videoWidth > 0;
    if (heldSince) {
      const over =
        until === "never"
          ? false
          : until === "next-picture"
            ? picture
            : picture && Date.now() - heldSince > 3_000;
      if (!over) return;
      heldSince = 0;
      last.style.display = "none";
    }
    if (picture) {
      last.getContext("2d")?.drawImage(video, 0, 0, 320, 180);
      drawn = true;
    } else if (drawn) {
      heldSince = Date.now();
      last.style.display = "block";
    }
  }, 100);
}

/** After a reload of the same lesson, goes on half a minute further on. */
function wrongPlace(): void {
  const seen = new Set<string>();
  let reloaded = false;
  new PerformanceObserver((list) => {
    for (const mark of list.getEntries() as PerformanceMark[]) {
      if (mark.name !== "veo:shaka-load") continue;
      const key = JSON.stringify(mark.detail);
      if (seen.has(key)) reloaded = true;
      seen.add(key);
    }
  }).observe({ type: "mark", buffered: true });
  document.addEventListener(
    "playing",
    (event) => {
      if (!reloaded || !(event.target instanceof HTMLVideoElement)) return;
      reloaded = false;
      event.target.currentTime += 30;
    },
    true,
  );
}

/** A fault by its name: the script for the page, and its argument. */
export const BAD_PLAYERS: Record<
  string,
  [script: (argument: never) => void, argument?: string]
> = {
  "held-picture": [stillPicture, "three-seconds" satisfies StillUntil],
  "still-until-picture": [stillPicture, "next-picture" satisfies StillUntil],
  "still-forever": [stillPicture, "never" satisfies StillUntil],
  "wrong-place": [wrongPlace],
};
