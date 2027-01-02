import { measuredSegmentBandwidth } from "../core/measuredSegmentBandwidth.ts";
import type { PlayerController } from "../react/PlayerController.ts";
import type { SpriteStoryboardLoader } from "./SpriteStoryboardLoader.ts";

/** A lesson whose picture is there by then needs no still, nor its download. */
export const START_STILL_AFTER_MS = 400;

/**
 * Bits per second the page must have seen its video pieces come at. The still
 * shares the line with the lesson's first pieces: on 0.5 Mbps the first
 * picture came 2.1 s later for it, on 3 Mbps 0.4 s, on 20 Mbps no later
 * (measured 2 Jan 2027).
 */
export const START_STILL_MIN_BANDWIDTH = 10_000_000;

/**
 * Shows a still of the lesson being opened, from its own storyboard and for
 * the place it starts at, while its first picture is not there yet. Once
 * only: a later reload of the lesson is somewhere else in it. The returned
 * function ends it, which a new lesson does.
 */
export function watchStartStill(
  controller: Pick<
    PlayerController,
    "getSnapshot" | "setStartStill" | "startPlace" | "subscribe"
  >,
  loader: Pick<SpriteStoryboardLoader, "still">,
  lineSpeed: () => number | null = () => measuredSegmentBandwidth(true),
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let over = false;
  /** The lesson the timer and the still are for. */
  let waiting: string | undefined;
  /** The lesson seen with a picture: loading it again is a reload. */
  let drawn: string | undefined;

  const end = (): void => {
    if (over) return;
    over = true;
    clearTimeout(timer);
    controller.setStartStill(null);
    unsubscribe();
  };
  const show = async (lesson: string | undefined, at: number) => {
    if ((lineSpeed() ?? 0) < START_STILL_MIN_BANDWIDTH) return;
    const frame = await loader.still(at);
    if (frame && !over && lesson === waiting) controller.setStartStill(frame);
  };
  const look = (): void => {
    if (over) return;
    const { awaitingPicture, error, lifecycle, source } =
      controller.getSnapshot().media;
    const lesson = source?.id ?? source?.src;
    const opening = awaitingPicture && !error;
    if (timer !== undefined && opening && lesson !== waiting) {
      clearTimeout(timer);
      timer = undefined;
      waiting = undefined;
      controller.setStartStill(null);
    }
    if (timer !== undefined) {
      if (!opening) end();
    } else if (!opening) {
      // A load names its lesson a moment before it waits for the picture.
      if (lifecycle !== "loading") drawn = lesson;
    } else if (lesson === drawn) {
      end();
    } else if (source?.streaming?.stillBeforePicture !== false) {
      waiting = lesson;
      timer = setTimeout(
        () => void show(lesson, controller.startPlace()),
        START_STILL_AFTER_MS,
      );
    }
  };
  const unsubscribe = controller.subscribe(look);
  look();
  return end;
}
