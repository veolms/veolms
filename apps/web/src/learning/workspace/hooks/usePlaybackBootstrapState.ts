import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
  type RefObject,
} from "react";
import type { VideoPlaybackBootstrap } from "@veolms/contracts";
import { onPlaybackAccessRefused } from "../../playbackAccessRefused";
import {
  getCachedVideoPlaybackBootstrap,
  refreshVideoPlaybackToken,
  VideoPlaybackBootstrapError,
} from "../../videoPlaybackBootstrap";

export interface UsePlaybackBootstrapStateArgs {
  awaitedLessonUuid: string | null;
  courseSlug: string | undefined;
  isAuthenticated: boolean;
  selectedLesson: number;
  setPlaybackBootstrapError: Dispatch<
    SetStateAction<VideoPlaybackBootstrapError | null>
  >;
}

export interface UsePlaybackBootstrapStateResult {
  protectedPlayback: boolean;
  playbackRequestKey: string;
  playbackBootstrap: VideoPlaybackBootstrap | null;
  setPlaybackBootstrap: Dispatch<SetStateAction<VideoPlaybackBootstrap | null>>;
  playbackBootstrapAttempt: number;
  playbackRequestKeyRef: RefObject<string | null>;
  refreshPlaybackToken: () => Promise<{ token: string; expiresAt: number }>;
  retryPlaybackBootstrap: () => void;
}

export function usePlaybackBootstrapState({
  awaitedLessonUuid,
  courseSlug,
  isAuthenticated,
  selectedLesson,
  setPlaybackBootstrapError,
}: UsePlaybackBootstrapStateArgs): UsePlaybackBootstrapStateResult {
  const protectedPlayback = Boolean(courseSlug);
  const playbackRequestKey = `${courseSlug ?? ""}\u0000${selectedLesson}\u0000${isAuthenticated ? "authenticated" : "guest"}`;
  // Each bootstrap is kept with the lesson it was set for. It is replaced by
  // an effect, a render after another lesson is selected; for that render
  // the last lesson's used to be handed on, and the player, already given
  // the new lesson's key, loaded the lesson being left again under it and
  // played it on while the new one's bootstrap was on its way. Now a
  // lesson only ever gets its own (or, until it has it, the one cached for
  // it, or none).
  const lessonKey = `${courseSlug ?? ""}\u0000${selectedLesson}`;
  const [storedBootstrap, setStoredBootstrap] = useState<{
    lessonKey: string;
    bootstrap: VideoPlaybackBootstrap | null;
  }>(() => ({
    lessonKey,
    bootstrap: courseSlug
      ? getCachedVideoPlaybackBootstrap({
          courseSlug,
          lessonNumber: selectedLesson,
        })
      : null,
  }));
  const setPlaybackBootstrap = useCallback<
    Dispatch<SetStateAction<VideoPlaybackBootstrap | null>>
  >(
    (next) =>
      setStoredBootstrap((current) => {
        const bootstrap =
          typeof next === "function"
            ? next(current.lessonKey === lessonKey ? current.bootstrap : null)
            : next;
        return current.lessonKey === lessonKey &&
          current.bootstrap === bootstrap
          ? current
          : { lessonKey, bootstrap };
      }),
    [lessonKey],
  );
  const lessonBootstrap =
    storedBootstrap.lessonKey === lessonKey
      ? storedBootstrap.bootstrap
      : courseSlug
        ? getCachedVideoPlaybackBootstrap({
            courseSlug,
            lessonNumber: selectedLesson,
          })
        : null;
  // Read when a new token is asked for, so that the callback stays the same
  // one: with another, the player would be given a new source.
  const playingLessonRef = useRef<
    { key: string; id: VideoPlaybackBootstrap["lessonId"] } | undefined
  >(undefined);
  // Asked for by its number at once, and used once it is the lesson meant: the
  // answer names its lesson, so nothing waits for the course's list. A lesson
  // the player already has keeps its video until the selection moves on:
  // taken away for that moment, the player was closed and built again.
  const playbackBootstrap =
    awaitedLessonUuid &&
    lessonBootstrap &&
    String(lessonBootstrap.lessonId) !== awaitedLessonUuid &&
    playingLessonRef.current?.key !== lessonKey
      ? null
      : lessonBootstrap;
  const [playbackBootstrapAttempt, setPlaybackBootstrapAttempt] = useState(0);
  const playbackRequestKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (playbackBootstrap) {
      playingLessonRef.current = {
        key: lessonKey,
        id: playbackBootstrap.lessonId,
      };
    } else if (playingLessonRef.current?.key !== lessonKey) {
      // A lesson without a video was opened since: the player let go of it.
      playingLessonRef.current = undefined;
    }
  }, [lessonKey, playbackBootstrap]);
  const refreshPlaybackToken = useCallback(async () => {
    if (!courseSlug) {
      throw new Error("A course is required to refresh playback access.");
    }
    const playing = playingLessonRef.current;
    return refreshVideoPlaybackToken({
      courseSlug,
      lessonNumber: selectedLesson,
      lessonId: playing?.key === lessonKey ? playing.id : undefined,
    });
  }, [courseSlug, lessonKey, selectedLesson]);

  const retryPlaybackBootstrap = useCallback(() => {
    playbackRequestKeyRef.current = null;
    setPlaybackBootstrapError(null);
    setPlaybackBootstrap(null);
    setPlaybackBootstrapAttempt((attempt) => attempt + 1);
  }, [setPlaybackBootstrap, setPlaybackBootstrapError]);
  // Access ended while the lesson was open: asked for again, it comes back
  // refused, and the page shows its lock in the player's place.
  useEffect(
    () =>
      onPlaybackAccessRefused((refused) => {
        if (
          refused.courseSlug === courseSlug &&
          refused.lessonNumber === selectedLesson
        ) {
          retryPlaybackBootstrap();
        }
      }),
    [courseSlug, retryPlaybackBootstrap, selectedLesson],
  );
  return {
    protectedPlayback,
    playbackRequestKey,
    playbackBootstrap,
    setPlaybackBootstrap,
    playbackBootstrapAttempt,
    playbackRequestKeyRef,
    refreshPlaybackToken,
    retryPlaybackBootstrap,
  };
}
