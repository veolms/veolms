/**
 * The last picture of a video, kept over it while the same lesson is loaded
 * again (a repair after a damaged piece, the load back up in quality, a
 * codec switch): without it the screen is black until the new first frame.
 *
 * It is a canvas beside the video element, in the video's box and fit.
 * Nothing reads the canvas back, so a video from another origin can be
 * drawn. A locked video draws as black: there the element itself stays,
 * paused, and the lesson loads into the player's second element (`keep`,
 * and `moveToSecondElement` in the engine). To leave it out:
 * `streaming.keepPictureOnReload: false`, or take the `ReloadStill` calls
 * out of the engine.
 */
import type { VideoEngineSnapshot } from "../../core/snapshot";
import type { VideoSource } from "../../core/types";
import { withoutPathToken } from "./hls-inline-manifest";

const HAVE_CURRENT_DATA = 2;
/** Once the new first frame is decoded, it has this long to be drawn. */
const DRAWN_WAIT_MS = 250;
/** A still goes after this long at the latest, whatever the load does. */
const STILL_LIMIT_MS = 10_000;

/**
 * Set once the second element let a reload down (it failed there, or its
 * picture did not come within the limit): a second locked decoder may be
 * refused, and nothing says so beforehand. From then on, until the page is
 * loaded again, locked lessons reload the old way.
 */
export const secondElement = { refused: false };

/**
 * Whether a load of `source` is a reload of the lesson on screen, whose
 * picture may stay: the same id and the same video, still loaded and without
 * an error. The id alone is not enough: it is the lesson's place in the
 * course, and stands for another video once the lessons are put in another
 * order. Of the address, a new path token does not count.
 */
export function keepsPictureOnReload(
  source: VideoSource,
  shown: Pick<VideoEngineSnapshot, "source" | "error">,
): boolean {
  return (
    source.id !== undefined &&
    source.id === shown.source?.id &&
    withoutPathToken(source.src) === withoutPathToken(shown.source.src) &&
    !shown.error &&
    (source.streaming?.keepPictureOnReload ?? true)
  );
}

/** Whether `media` shows a picture in the page now, one that could stay. */
export function showsPicture(
  media: HTMLMediaElement,
): media is HTMLVideoElement {
  return (
    typeof document !== "undefined" &&
    typeof HTMLVideoElement !== "undefined" &&
    media instanceof HTMLVideoElement &&
    media.isConnected &&
    media.readyState >= HAVE_CURRENT_DATA &&
    media.videoWidth > 0 &&
    // In those the picture is not in the page, where a still would be.
    document.pictureInPictureElement !== media &&
    document.fullscreenElement !== media &&
    !(media as { webkitDisplayingFullscreen?: boolean })
      .webkitDisplayingFullscreen &&
    // Behind a poster, or a video still loading: no picture to keep.
    getComputedStyle(media).visibility !== "hidden"
  );
}

/** What `media` shows now, drawn over it, or null when it shows nothing. */
function drawStill(media: HTMLMediaElement): HTMLCanvasElement | null {
  // With keys its frames draw as black, and that cannot be seen without
  // reading the canvas back.
  if (!showsPicture(media) || media.mediaKeys) return null;
  const style = getComputedStyle(media);
  const canvas = document.createElement("canvas");
  canvas.width = media.videoWidth;
  canvas.height = media.videoHeight;
  try {
    const context = canvas.getContext("2d");
    if (!context) throw new Error("no 2d context");
    context.drawImage(media, 0, 0);
  } catch {
    canvas.width = canvas.height = 0;
    return null;
  }
  canvas.setAttribute("aria-hidden", "true");
  canvas.setAttribute("data-video-player-reload-still", "");
  Object.assign(canvas.style, {
    position: "absolute",
    left: `${media.offsetLeft}px`,
    top: `${media.offsetTop}px`,
    width: `${media.offsetWidth}px`,
    height: `${media.offsetHeight}px`,
    objectFit: style.objectFit,
    objectPosition: style.objectPosition,
    pointerEvents: "none",
  });
  media.after(canvas);
  return canvas;
}

export class ReloadStill {
  #drop: (() => void) | null = null;
  #release: (() => void) | null = null;

  /** Keeps the picture `media` shows now; an earlier one goes. */
  take(media: HTMLMediaElement): void {
    this.drop();
    const canvas = drawStill(media);
    if (!canvas) return;
    this.keep(media, () => {
      canvas.remove();
      // Its pixels are given back now, not at the next garbage collection.
      canvas.width = canvas.height = 0;
    });
  }

  /**
   * Something else holds the old picture until `media` draws its new first
   * frame (or the still goes for another reason): `uncover` takes it away.
   * With `hidden`, `media` is out of sight until then. Chrome 159 gave such
   * a video its frame callback before `loadeddata` (measured), so one asked
   * for here waited for a frame that had come already, the sound running:
   * the frame decoded is enough, and the next painting of the page shows
   * it (31 ms after `loadeddata`, measured). `onLimit`: the limit ended it.
   */
  keep(
    media: HTMLMediaElement,
    uncover: () => void,
    { hidden = false, onLimit = (): void => undefined } = {},
  ): void {
    this.drop();
    const video = media as HTMLVideoElement;
    const { offsetWidth, offsetHeight } = video;
    let decoded = false;
    let shown = false;
    const drop = (): void => {
      if (this.#drop !== drop) return;
      this.#drop = null;
      this.#release = null;
      window.clearTimeout(timer);
      video.removeEventListener("loadeddata", onData);
      resized?.disconnect();
      uncover();
    };
    const whenDrawn = (): void => {
      if (!decoded || !shown) return;
      window.clearTimeout(timer);
      const next = hidden
        ? window.requestAnimationFrame?.bind(window)
        : video.requestVideoFrameCallback?.bind(video);
      if (typeof next !== "function") return drop();
      // A paused video whose frame is drawn already never calls back, and a
      // page in the background paints nothing.
      timer = window.setTimeout(drop, DRAWN_WAIT_MS);
      next(drop);
    };
    // The old video sent this long ago: this one is the new video's.
    const onData = (): void => {
      decoded = true;
      whenDrawn();
    };
    video.addEventListener("loadeddata", onData);
    let timer = window.setTimeout(() => {
      if (this.#drop === drop) onLimit();
      drop();
    }, STILL_LIMIT_MS);
    // Full screen, the small player, a turned phone: it no longer fits.
    const resized =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => {
            if (
              video.offsetWidth !== offsetWidth ||
              video.offsetHeight !== offsetHeight
            ) {
              drop();
            }
          });
    resized?.observe(video);
    this.#drop = drop;
    this.#release = (): void => {
      shown = true;
      whenDrawn();
    };
  }

  /** The reloaded video is shown again: the still goes at its first frame. */
  release(): void {
    this.#release?.();
  }

  /** Takes the still away at once. */
  drop(): void {
    this.#drop?.();
  }
}
