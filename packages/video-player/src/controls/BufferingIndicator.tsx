import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { usePlayerController } from "../react/context";
import {
  handOverLoaderWait,
  LOADER_DELAY_MS,
  loaderDelayLeft,
  loaderWaitStart,
  useLoaderDue,
} from "../react/loadingWait";
import { setLoaderVisible } from "../react/loaderVisibility";
import { useAwaitingFirstFrame } from "../react/useAwaitingFirstFrame";
import { usePlayerState } from "../react/usePlayerState";
import { classNames } from "../utils/classNames";
import {
  isCurrentPositionBuffered,
  isPlaybackStalled,
} from "../core/playbackStall";

export interface BufferingIndicatorProps {
  delay?: number;
  /**
   * Shows the spinner at once during startup and play/resume waits, without
   * the delay every other wait has. Off by default.
   */
  immediatePlayWaits?: boolean;
}

export interface VideoLoadingSpinnerProps {
  className?: string;
}

const FIRST_FRAME_HIDE_TIMEOUT_MS = 400;

export const VideoLoadingSpinner = memo(function VideoLoadingSpinner({
  className,
}: VideoLoadingSpinnerProps) {
  return (
    <span
      aria-hidden="true"
      className={classNames(
        "video-player-buffering-spinner size-12 overflow-visible",
        className ?? "text-(--video-player-control-text)",
      )}
      data-video-player-buffering-spinner=""
    >
      <span className="video-player-buffering-spinner__arc" />
    </span>
  );
});

/**
 * The spinner of a waiting surface drawn in the player's place: like the
 * player's own, it is seen only once the wait has lasted long enough, and
 * one takes over the other's wait (useLoaderDue).
 */
export function DelayedVideoLoadingSpinner(props: VideoLoadingSpinnerProps) {
  return useLoaderDue() ? <VideoLoadingSpinner {...props} /> : null;
}

function isInitialLoadingLifecycle(lifecycle: string): boolean {
  return (
    lifecycle === "idle" ||
    lifecycle === "attached" ||
    lifecycle === "loading" ||
    lifecycle === "unloading"
  );
}

export function BufferingIndicator({
  delay = LOADER_DELAY_MS,
  immediatePlayWaits = false,
}: BufferingIndicatorProps) {
  const controller = usePlayerController();
  const awaitingFirstFrame = useAwaitingFirstFrame(controller);
  const {
    awaitingKey,
    initialLoading,
    playInFlight,
    playbackHasBegun,
    startPending,
    waitingForMedia,
  } = usePlayerState(
    (snapshot) => {
      const { lifecycle } = snapshot.media;
      const initialLoading = isInitialLoadingLifecycle(lifecycle);
      const currentPositionBuffered = isCurrentPositionBuffered(snapshot.media);
      const playbackHasBegun = snapshot.media.playing || snapshot.media.ended;
      // Seeking temporarily drops `playing` to false; do not treat a seek as an
      // initial play-in-flight wait, otherwise the 500ms delay is bypassed and
      // the spinner flashes on every short seek (Task #82).
      const playInFlight =
        !playbackHasBegun && !snapshot.media.paused && !snapshot.media.seeking;
      // Play has been asked for and nothing is buffered to play from.
      const startPending =
        snapshot.media.error === null &&
        !snapshot.ui.scrubbing &&
        !snapshot.media.paused &&
        !snapshot.media.ended &&
        !currentPositionBuffered;
      return {
        awaitingKey: snapshot.media.awaitingKey,
        initialLoading,
        playInFlight,
        playbackHasBegun,
        startPending,
        // A player that has failed is not waiting for anything: it says
        // so, and a spinner turning over that message would say it is
        // still trying. (A play that was asked for before the failure
        // stays "in flight", which is what kept the spinner up.)
        // A seek waits out the delay like any other pause, so a short one
        // shows no loader; the play button is away for all of it when the
        // place is not fetched yet (isLoaderUp), so the two never meet.
        waitingForMedia:
          snapshot.media.error === null &&
          !snapshot.ui.scrubbing &&
          (initialLoading ||
            playInFlight ||
            snapshot.media.seeking ||
            isPlaybackStalled(snapshot.media)),
      };
    },
    (left, right) =>
      left.awaitingKey === right.awaitingKey &&
      left.initialLoading === right.initialLoading &&
      left.playInFlight === right.playInFlight &&
      left.playbackHasBegun === right.playbackHasBegun &&
      left.startPending === right.startPending &&
      left.waitingForMedia === right.waitingForMedia,
  );
  // A newly opened video waiting for its first frame. It waits out the delay
  // like any other (most are over before it); the play button is away for
  // all of it (isLoaderUp), so the black frame never shows a play icon.
  const firstFrameWait = awaitingFirstFrame && startPending;
  const waiting = waitingForMedia || firstFrameWait;
  const immediate =
    delay <= 0 || (immediatePlayWaits && (initialLoading || playInFlight));
  const [visible, setVisible] = useState(() => waiting && immediate);
  const visibleRef = useRef(visible);
  const holdForFirstFrameRef = useRef(false);
  // When the wait going on began, null while there is none.
  const waitStartRef = useRef<number | null>(null);
  useLayoutEffect(
    () => () => {
      if (waitStartRef.current !== null) {
        handOverLoaderWait(waitStartRef.current);
      }
    },
    [],
  );
  // Declared before the effect below, so on every commit it has already
  // run when that effect reads these refs.
  useEffect(() => {
    visibleRef.current = visible;
    // Held for the first picture only on a newly opened video, whose frame
    // is not there yet. After a seek the new frame is already showing when
    // the data arrives, and the play button comes back then (see
    // LessonCentralControls), so the loader goes with it, not after it.
    if (firstFrameWait) {
      holdForFirstFrameRef.current = true;
    }
  });

  useEffect(() => {
    if (waiting) {
      const startedAt = (waitStartRef.current ??= loaderWaitStart());
      if (visibleRef.current || immediate) {
        setVisible(true);
        return;
      }
      const showTimer = window.setTimeout(
        () => setVisible(true),
        loaderDelayLeft(startedAt, delay),
      );
      return () => window.clearTimeout(showTimer);
    }
    waitStartRef.current = null;

    if (!visibleRef.current) {
      return undefined;
    }

    if (!holdForFirstFrameRef.current || !playbackHasBegun) {
      holdForFirstFrameRef.current = false;
      setVisible(false);
      return undefined;
    }

    holdForFirstFrameRef.current = false;
    let cancelled = false;
    const hide = () => {
      if (!cancelled) setVisible(false);
    };
    const timeoutId = window.setTimeout(hide, FIRST_FRAME_HIDE_TIMEOUT_MS);
    void controller.waitForPresentedFrame().then(() => {
      window.clearTimeout(timeoutId);
      hide();
    });
    return () => {
      cancelled = true;
      window.clearTimeout(timeoutId);
    };
  }, [controller, delay, immediate, playbackHasBegun, waiting]);

  // Told to the play button in the middle, which steps aside for it.
  useLayoutEffect(() => {
    setLoaderVisible(controller, visible);
  }, [controller, visible]);
  useLayoutEffect(
    () => () => setLoaderVisible(controller, false),
    [controller],
  );

  const label = awaitingKey
    ? "Unlocking the video"
    : initialLoading
      ? "Loading video"
      : "Buffering video";

  return (
    <div
      className="pointer-events-none absolute inset-0 z-40 grid place-items-center"
      role={visible ? "status" : undefined}
      aria-label={visible ? label : undefined}
      aria-hidden={visible ? undefined : true}
      data-video-player-buffering-overlay=""
      data-video-player-buffering-visible={visible ? "true" : "false"}
    >
      <VideoLoadingSpinner />
      {awaitingKey ? (
        // Hung under the spinner, which stays in the middle.
        <span className="absolute inset-x-0 top-1/2 mt-9 px-3 text-center text-xs font-medium text-(--video-player-control-text)">
          {label}
        </span>
      ) : null}
    </div>
  );
}
