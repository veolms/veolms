import { useCallback, useEffect, useMemo, useRef } from "react";
import type { FocusEvent, PointerEvent } from "react";
import {
  scheduleLessonHoverPreload,
  warmLessonPlayback,
} from "./earlyHlsPreload";
import { canAffordSecondPlayer } from "./player/playbackHeadroom";
import { currentPlayerSwitches } from "./player/playerSwitches";
import { prepareLessonStart } from "./player/prepareLessonStart";

export interface LessonHoverPreloadHandlers {
  onPointerEnter: (event: PointerEvent<HTMLElement>) => void;
  onPointerLeave: () => void;
  onFocus: (event: FocusEvent<HTMLElement>) => void;
  onBlur: () => void;
  onPointerDown: (event: PointerEvent<HTMLElement>) => void;
  /** Call on click: the lesson opens on its own path from here. */
  cancel: () => void;
}

/**
 * Preloads a lesson's video while the pointer or keyboard focus rests on its
 * entry in the course content list (see `scheduleLessonHoverPreload`).
 * A mouse press asks for the lesson's playback answer (the request it opens
 * with) at once, before the click: a click quicker than the hover's wait
 * found nothing on its way. The press also has the CDN get the lesson's
 * start ready, which a hover no longer does (a weak guess); the click's own
 * warm-up then leaves out the files already asked for. A press also has the
 * lesson's first pieces fetched by themselves (prepareLessonStart.ts: no
 * player, no key), on every computer: a click within 0.12 s of reaching the
 * row found only the answer. The hover's own preparation is left as it is,
 * and takes these pieces over (`preparedLessonKept` off: as before). That answer decides when the video can start:
 * held back 0.3 s, the first frame of a switched lesson came 0.35 s later
 * (medians of 7, 2 Dec 2026). Touch is left out: a finger landing on a row
 * is as often a scroll of the list as a tap, and asking then sent a request
 * for a scroll in a test. A tap is known at its click: from there the first
 * pieces are fetched while the page renders for the lesson
 * (prepareLessonStart.ts), as they are on a computer too small for a second
 * player. Returns undefined when the lesson should not be
 * preloaded.
 */
export function useLessonHoverPreload(
  courseKey: string | undefined,
  lessonNumber: number,
  enabled: boolean,
): LessonHoverPreloadHandlers | undefined {
  const cancelRef = useRef<(() => void) | null>(null);
  const touchedRef = useRef(false);
  /** Drops the pieces a press began, until its lesson is opened. */
  const dropPressedRef = useRef<(() => void) | null>(null);

  const cancel = useCallback(() => {
    cancelRef.current?.();
    cancelRef.current = null;
    dropPressedRef.current?.();
    dropPressedRef.current = null;
  }, []);

  const schedule = useCallback(() => {
    if (!courseKey) return;
    cancelRef.current?.();
    cancelRef.current = scheduleLessonHoverPreload(courseKey, lessonNumber);
  }, [courseKey, lessonNumber]);

  const press = useCallback(
    (event: PointerEvent<HTMLElement>) => {
      touchedRef.current = event.pointerType === "touch";
      if (!courseKey) return;
      if (event.pointerType !== "mouse" || event.button !== 0) return;
      void warmLessonPlayback(courseKey, lessonNumber);
      if (currentPlayerSwitches().preparedLessonKept !== false) {
        // The same lesson again (the hover's, a second press) is the one
        // preparation, not a second.
        dropPressedRef.current = prepareLessonStart(courseKey, lessonNumber);
      }
    },
    [courseKey, lessonNumber],
  );

  const open = useCallback(() => {
    // Opened: what a press began is no longer a guess that `cancel` drops.
    if (
      courseKey &&
      (touchedRef.current || dropPressedRef.current || !canAffordSecondPlayer())
    ) {
      prepareLessonStart(courseKey, lessonNumber, true);
    }
    cancel();
  }, [cancel, courseKey, lessonNumber]);

  useEffect(() => cancel, [cancel]);
  useEffect(() => {
    if (!enabled) cancel();
  }, [cancel, enabled]);

  return useMemo(
    () =>
      enabled && courseKey
        ? {
            onPointerEnter: (event: PointerEvent<HTMLElement>) => {
              if (event.pointerType === "touch") return;
              schedule();
            },
            onPointerLeave: cancel,
            onPointerDown: press,
            onFocus: (event: FocusEvent<HTMLElement>) => {
              // Only keyboard focus: a mouse press focuses the button too.
              if (event.currentTarget.matches(":focus-visible")) schedule();
            },
            onBlur: cancel,
            cancel: open,
          }
        : undefined,
    [cancel, courseKey, enabled, open, press, schedule],
  );
}
