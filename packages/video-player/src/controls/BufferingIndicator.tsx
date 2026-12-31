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
  isInitialLoadingLifecycle,
  isStartPending,
  isWaitingForMedia,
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

/** With `loaderUntilPicture` off: how long the loader waits for the frame. */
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

export function BufferingIndicator({
  delay = LOADER_DELAY_MS,
  immediatePlayWaits = false,
}: BufferingIndicatorProps) {
  const controller = usePlayerController();
  const awaitingFirstFrame = useAwaitingFirstFrame(controller);
  const {
    awaitingKey,
    frozen,
    initialLoading,
    playInFlight,
    startPending,
    waitingForMedia,
  } = usePlayerState(
    ({ media, ui }) => ({
      awaitingKey: media.awaitingKey,
      frozen: media.frozen,
      initialLoading: isInitialLoadingLifecycle(media.lifecycle),
      // Seeking temporarily drops `playing` to false; do not treat a seek
      // as an initial play-in-flight wait, otherwise the 500ms delay is
      // bypassed and the spinner flashes on every short seek (Task #82).
      playInFlight:
        !media.playing && !media.ended && !media.paused && !media.seeking,
      // The play button is away for all of a wait (isLoaderUp, and the
      // loader's own state below), so the two never meet.
      waitingForMedia: isWaitingForMedia(media, ui.scrubbing),
      startPending: isStartPending(media, ui.scrubbing),
    }),
    (left, right) =>
      left.awaitingKey === right.awaitingKey &&
      left.frozen === right.frozen &&
      left.initialLoading === right.initialLoading &&
      left.playInFlight === right.playInFlight &&
      left.startPending === right.startPending &&
      left.waitingForMedia === right.waitingForMedia,
  );
  // Only with `loaderUntilPicture` off (isStartPending): the wait for a newly
  // opened video's first frame, as it was before the engine told of it.
  const firstFrameWait = awaitingFirstFrame && startPending;
  const waiting = waitingForMedia || firstFrameWait;
  // A freeze has lasted the half second already when it is told.
  const immediate =
    delay <= 0 ||
    frozen ||
    (immediatePlayWaits && (initialLoading || playInFlight));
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
    if (firstFrameWait) holdForFirstFrameRef.current = true;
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
    if (!visibleRef.current) return undefined;
    const hold = holdForFirstFrameRef.current;
    holdForFirstFrameRef.current = false;
    const { ended, playing } = controller.getSnapshot().media;
    if (!hold || !(playing || ended)) {
      setVisible(false);
      return undefined;
    }
    let cancelled = false;
    const hide = () => {
      if (!cancelled) setVisible(false);
    };
    const timeoutId = window.setTimeout(hide, FIRST_FRAME_HIDE_TIMEOUT_MS);
    void controller.waitForPresentedFrame().then(hide);
    return () => {
      cancelled = true;
      window.clearTimeout(timeoutId);
    };
  }, [controller, delay, immediate, waiting]);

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
