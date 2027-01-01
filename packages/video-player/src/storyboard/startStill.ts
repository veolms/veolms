import type { PlayerController } from "../react/PlayerController.ts";
import type { SpriteStoryboardLoader } from "./SpriteStoryboardLoader.ts";

/** A lesson whose picture is there by then needs no still, nor its download. */
export const START_STILL_AFTER_MS = 400;

/**
 * Shows a still of the lesson being opened, from its own storyboard and for
 * the place it starts at, while its first picture is not there yet. Once
 * only: a later reload of the lesson is somewhere else in it. The returned
 * function ends it, which a new lesson does.
 */
export function watchStartStill(
  controller: Pick<
    PlayerController,
    "getSnapshot" | "setStartStill" | "subscribe"
  >,
  loader: Pick<SpriteStoryboardLoader, "still">,
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let over = false;
  /** The lesson seen with a picture: loading it again is a reload. */
  let drawn: string | undefined;

  const end = (): void => {
    if (over) return;
    over = true;
    clearTimeout(timer);
    controller.setStartStill(null);
    unsubscribe();
  };
  const show = async (): Promise<void> => {
    const { source } = controller.getSnapshot().media;
    const frame = await loader.still(source?.startTime ?? 0);
    if (frame && !over) controller.setStartStill(frame);
  };
  const look = (): void => {
    if (over) return;
    const { awaitingPicture, error, source } = controller.getSnapshot().media;
    const lesson = source?.id ?? source?.src;
    const opening = awaitingPicture && !error;
    if (timer !== undefined) {
      if (!opening) end();
    } else if (!opening) {
      drawn = lesson;
    } else if (lesson === drawn) {
      end();
    } else if (source?.streaming?.stillBeforePicture !== false) {
      timer = setTimeout(() => void show(), START_STILL_AFTER_MS);
    }
  };
  const unsubscribe = controller.subscribe(look);
  look();
  return end;
}
