import { useCallback, useEffect, useMemo, useRef } from "react";
import type { FocusEvent, PointerEvent } from "react";
import { scheduleLessonHoverPreload } from "./earlyHlsPreload";
import { getVideoPlaybackBootstrap } from "./videoPlaybackBootstrap";

/**
 * A finger resting this long on a lesson is a tap on its way, not the start
 * of a scroll (a scroll is called off with `pointercancel` as the list
 * starts to move, usually sooner than this).
 */
const PRESS_TOUCH_DELAY_MS = 60;

export interface LessonHoverPreloadHandlers {
  onPointerEnter: (event: PointerEvent<HTMLElement>) => void;
  onPointerLeave: () => void;
  onFocus: (event: FocusEvent<HTMLElement>) => void;
  onBlur: () => void;
  onPointerDown: (event: PointerEvent<HTMLElement>) => void;
  onPointerCancel: () => void;
  /** Call on click: the lesson opens on its own path from here. */
  cancel: () => void;
}

/**
 * Preloads a lesson's video while the pointer or keyboard focus rests on its
 * entry in the course content list (see `scheduleLessonHoverPreload`).
 * Touch has no hover: there the lesson's playback answer (the request it
 * opens with) is asked for as the finger lands, and the tap that follows
 * finds it on its way. That answer decides when the video can start: held
 * back 0.3 s, the first frame of a switched lesson came 0.35 s later
 * (medians of 7, 2 Dec 2026). Returns undefined when the lesson should not
 * be preloaded.
 */
export function useLessonHoverPreload(
  courseKey: string | undefined,
  lessonNumber: number,
  enabled: boolean,
): LessonHoverPreloadHandlers | undefined {
  const cancelRef = useRef<(() => void) | null>(null);
  const pressTimerRef = useRef<number | undefined>(undefined);

  const cancelPress = useCallback(() => {
    window.clearTimeout(pressTimerRef.current);
    pressTimerRef.current = undefined;
  }, []);

  const press = useCallback(
    (event: PointerEvent<HTMLElement>) => {
      if (!courseKey) return;
      if (event.pointerType === "mouse" && event.button !== 0) return;
      cancelPress();
      const ask = () => {
        pressTimerRef.current = undefined;
        void getVideoPlaybackBootstrap({
          courseSlug: courseKey,
          lessonNumber,
        }).catch(() => undefined);
      };
      // A mouse press is a press; a finger may be starting a scroll.
      if (event.pointerType === "mouse") ask();
      else pressTimerRef.current = window.setTimeout(ask, PRESS_TOUCH_DELAY_MS);
    },
    [cancelPress, courseKey, lessonNumber],
  );

  const cancel = useCallback(() => {
    cancelRef.current?.();
    cancelRef.current = null;
  }, []);

  const schedule = useCallback(() => {
    if (!courseKey) return;
    cancelRef.current?.();
    cancelRef.current = scheduleLessonHoverPreload(courseKey, lessonNumber);
  }, [courseKey, lessonNumber]);

  useEffect(() => cancel, [cancel]);
  useEffect(() => cancelPress, [cancelPress]);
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
            onPointerLeave: () => {
              cancel();
              cancelPress();
            },
            onPointerDown: press,
            onPointerCancel: cancelPress,
            onFocus: (event: FocusEvent<HTMLElement>) => {
              // Only keyboard focus: a mouse press focuses the button too.
              if (event.currentTarget.matches(":focus-visible")) schedule();
            },
            onBlur: cancel,
            cancel,
          }
        : undefined,
    [cancel, cancelPress, courseKey, enabled, press, schedule],
  );
}
