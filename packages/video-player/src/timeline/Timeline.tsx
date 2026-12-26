import {
  useCallback,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { formatMediaTime } from "../accessibility/formatMediaTime";
import type { Chapter } from "../chapters/chapterTypes";
import { usePlayerController } from "../react/context";
import { playerRectOf, toPlayerPoint } from "../react/pageFullscreen";
import { usePlayerState } from "../react/usePlayerState";
import {
  clamp,
  normalizeBufferedRanges,
  pointerPositionToTime,
  positionTimelineMarkers,
  timeToPositionPercent,
} from "./timelineMath";
import { TimelinePreview, type TimelinePreviewLayout } from "./TimelinePreview";

const KEYBOARD_SEEK_SECONDS = 5;
/**
 * After a drag is let go with the pointer still on the timeline, the hover
 * preview stays away until the pointer has moved this far: the drag has
 * just shown that moment over the whole video, and the lesson plays on
 * from it.
 */
const HOVER_AFTER_DRAG_DISTANCE_PX = 6;
/** Visual gap between two chapter segments of the track, in pixels. */
const SEGMENT_GAP_PX = 3;
// The hovered chapter grows by being made taller rather than scaled: a
// scaled track stretches its rounded ends into flat ovals, a taller one
// keeps them fully round.
// Keyboard focus is read from the slider, never as "has a focused element
// inside": with one such rule in the app's stylesheet, Chrome restyles the
// whole page for every element added or removed anywhere on it (30 ms in a
// chat of 400 messages, 50 to 70 ms on a lesson page).
const TRACK_CLASS =
  "absolute top-1/2 h-1 -translate-y-1/2 overflow-hidden rounded-full bg-white/30 transition-[height,scale] duration-150 [@media(hover:hover)]:group-hover/timeline:h-1.5 group-focus-visible/slider:h-1.5 group-data-[scrubbing=true]/timeline:h-1.5";

/**
 * Dragged back to where it started, the thumb offers to cancel the drag
 * within this distance (and never more than CANCEL_MAX_SECONDS of the
 * video). Nothing else pulls the thumb: it stays under the pointer, to the
 * second (the user's call: no snap to chapter starts or to the ends).
 */
const CANCEL_DISTANCE_PX = 8;
const CANCEL_MAX_SECONDS = 3;

interface TimelineSegment {
  id: string;
  start: number;
  end: number;
}

/**
 * Splits the track into one segment per chapter. Anything that cannot be
 * split meaningfully (no chapters, a single chapter, unknown duration) stays
 * one continuous track.
 */
function getTimelineSegments(
  chapters: readonly Chapter[],
  duration: number,
): TimelineSegment[] {
  const whole = [{ id: "timeline", start: 0, end: duration }];
  if (!Number.isFinite(duration) || duration <= 0 || chapters.length < 2) {
    return whole;
  }

  const segments = chapters.flatMap((chapter, index) => {
    const start = clamp(chapter.startTime, 0, duration);
    const end = clamp(
      chapters[index + 1]?.startTime ?? duration,
      start,
      duration,
    );
    return end > start ? [{ id: chapter.id, start, end }] : [];
  });
  const first = segments[0];
  if (!first || segments.length < 2) return whole;
  // The track always starts at zero even if the first chapter does not.
  first.start = 0;
  return segments;
}

export interface TimelineProps {
  className?: string;
  ariaLabel?: string;
  showPreview?: boolean;
  previewLayout?: TimelinePreviewLayout;
}

export function Timeline({
  ariaLabel = "Video timeline",
  className = "",
  previewLayout = "follow",
  showPreview = true,
}: TimelineProps) {
  const controller = usePlayerController();
  const trackRef = useRef<HTMLDivElement | null>(null);
  const pointerIdRef = useRef<number | null>(null);
  // Where the video was when the drag began. A drag that wanders off and
  // comes back to this point catches on it, and letting go there
  // leaves the video where it was: "release to cancel".
  const scrubOriginRef = useRef<{ time: number; left: boolean } | null>(null);
  const [cancelArmed, setCancelArmed] = useState(false);
  // Where a mouse drag was let go, until the pointer moves away from it.
  const releaseXRef = useRef<number | null>(null);
  // What the drag in progress is made with: a finger's time pill rises
  // clear of the thumb.
  const [scrubPointerType, setScrubPointerType] = useState<string | null>(null);
  const {
    buffered,
    chapters,
    controlsVisible,
    currentTime,
    duration,
    markers,
    previewTime,
    scrubbing,
  } = usePlayerState(
    (snapshot) => ({
      buffered: snapshot.media.buffered,
      chapters: snapshot.chapters,
      controlsVisible: snapshot.ui.controlsVisible,
      currentTime: snapshot.media.currentTime,
      duration: snapshot.media.duration,
      markers: snapshot.markers,
      previewTime: snapshot.ui.previewTime,
      scrubbing: snapshot.ui.scrubbing,
    }),
    (left, right) =>
      left.buffered === right.buffered &&
      left.chapters === right.chapters &&
      left.controlsVisible === right.controlsVisible &&
      left.currentTime === right.currentTime &&
      left.duration === right.duration &&
      left.markers === right.markers &&
      left.previewTime === right.previewTime &&
      left.scrubbing === right.scrubbing,
  );

  // Where along the track a pointer is, in the player's own axes (a player
  // turned a quarter for a page full screen runs its track down the screen).
  const trackPosition = useCallback(
    (event: { clientX: number; clientY: number }) => {
      const track = trackRef.current;
      if (!track) return null;
      return {
        bounds: playerRectOf(track),
        x: toPlayerPoint(event.clientX, event.clientY, track).x,
      };
    },
    [],
  );

  const previewAtPointer = useCallback(
    (event: { clientX: number; clientY: number }) => {
      const position = trackPosition(event);
      if (!position) return 0;
      const time = pointerPositionToTime(position.x, position.bounds, duration);
      controller.setPreviewTime(time);
      return time;
    },
    [controller, duration, trackPosition],
  );

  // Where a drag at the pointer puts the playhead: on the pointer, or on the
  // start of a chapter when the pointer is close enough to one.
  const scrubAtPointer = useCallback(
    (event: { clientX: number; clientY: number }) => {
      const position = trackPosition(event);
      if (!position || position.bounds.width <= 0) return 0;
      const { bounds } = position;
      // The last pixel at either end is that end: a track can run a fraction
      // of a pixel past the screen, which a finger cannot reach.
      const fromStart = position.x - bounds.left;
      const fromEnd = bounds.left + bounds.width - position.x;
      const time =
        fromStart <= 1
          ? 0
          : fromEnd <= 1
            ? duration
            : pointerPositionToTime(position.x, bounds, duration);
      const cancelSeconds = Math.min(
        (CANCEL_DISTANCE_PX / bounds.width) * duration,
        CANCEL_MAX_SECONDS,
      );
      const origin = scrubOriginRef.current;
      const nearOrigin =
        origin !== null && Math.abs(origin.time - time) <= cancelSeconds;
      if (origin && !nearOrigin) origin.left = true;
      const cancelling = Boolean(origin?.left && nearOrigin);
      setCancelArmed(cancelling);
      const snapped = cancelling && origin ? origin.time : null;
      const target = snapped ?? time;
      controller.setPreviewTime(target);
      return target;
    },
    [controller, duration, trackPosition],
  );

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!Number.isFinite(duration) || duration <= 0) return;
    event.preventDefault();
    pointerIdRef.current = event.pointerId;
    setScrubPointerType(event.pointerType);
    scrubOriginRef.current = { time: currentTime, left: false };
    event.currentTarget.setPointerCapture(event.pointerId);
    controller.setScrubbing(true);
    controller.setControlsVisible(true);
    controller.scrubTo(scrubAtPointer(event));
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "touch" && pointerIdRef.current === null) return;
    if (pointerIdRef.current === event.pointerId) {
      controller.scrubTo(scrubAtPointer(event));
      return;
    }
    if (releaseXRef.current !== null) {
      if (
        Math.abs(event.clientX - releaseXRef.current) <
        HOVER_AFTER_DRAG_DISTANCE_PX
      ) {
        return;
      }
      releaseXRef.current = null;
    }
    previewAtPointer(event);
  };

  const finishPointerInteraction = (event: PointerEvent<HTMLDivElement>) => {
    if (pointerIdRef.current !== event.pointerId) return;
    controller.seekTo(scrubAtPointer(event));
    pointerIdRef.current = null;
    scrubOriginRef.current = null;
    setCancelArmed(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    controller.setScrubbing(false);
    // No hover preview where the drag ends (see HOVER_AFTER_DRAG_DISTANCE_PX).
    controller.setPreviewTime(null);
    releaseXRef.current = event.pointerType === "mouse" ? event.clientX : null;
  };

  const cancelPointerInteraction = (event: PointerEvent<HTMLDivElement>) => {
    if (pointerIdRef.current !== event.pointerId) return;
    pointerIdRef.current = null;
    scrubOriginRef.current = null;
    setCancelArmed(false);
    controller.setScrubbing(false);
    controller.setPreviewTime(null);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!Number.isFinite(duration) || duration <= 0) return;
    let nextTime: number | null = null;
    switch (event.key) {
      case "ArrowLeft":
      case "ArrowDown":
        nextTime = currentTime - KEYBOARD_SEEK_SECONDS;
        break;
      case "ArrowRight":
      case "ArrowUp":
        nextTime = currentTime + KEYBOARD_SEEK_SECONDS;
        break;
      case "PageDown":
        nextTime = currentTime - duration * 0.1;
        break;
      case "PageUp":
        nextTime = currentTime + duration * 0.1;
        break;
      case "Home":
        nextTime = 0;
        break;
      case "End":
        nextTime = duration;
        break;
      default:
        return;
    }
    event.preventDefault();
    controller.seekTo(clamp(nextTime, 0, duration));
  };

  // While dragging, the thumb and the played part follow the pointer, even
  // over parts not downloaded yet, where the video keeps its last frame
  // until the drag ends.
  const shownTime =
    scrubbing && previewTime !== null ? previewTime : currentTime;
  const progress = timeToPositionPercent(shownTime, duration);
  const bufferedRanges = normalizeBufferedRanges(buffered, duration);
  const positionedMarkers = positionTimelineMarkers(markers, duration);
  const segments = getTimelineSegments(chapters, duration);
  const segmented = segments.length > 1;
  const timelineAvailable = Number.isFinite(duration) && duration > 0;

  return (
    <div
      className={`group/timeline relative w-full touch-none ${className}`}
      data-controls-visible={controlsVisible ? "true" : "false"}
      data-scrubbing={scrubbing ? "true" : "false"}
    >
      {showPreview && previewTime !== null ? (
        <TimelinePreview
          duration={duration}
          layout={previewLayout}
          previewTime={previewTime}
          scrubbing={scrubbing}
          scrubPointerType={scrubPointerType}
        />
      ) : null}
      {cancelArmed ? (
        <div
          role="status"
          data-timeline-release-to-cancel=""
          className="pointer-events-none absolute bottom-[calc(100%+5.5rem)] left-1/2 z-90 -translate-x-1/2 rounded-full bg-black/75 px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap text-white shadow-[0_6px_18px_rgb(0_0_0/0.35)]"
        >
          Release to cancel
        </div>
      ) : null}
      <div
        ref={trackRef}
        role="slider"
        tabIndex={timelineAvailable ? 0 : -1}
        aria-disabled={!timelineAvailable}
        aria-label={ariaLabel}
        aria-valuemin={0}
        aria-valuemax={Number.isFinite(duration) ? Math.round(duration) : 0}
        aria-valuenow={Math.round(currentTime)}
        aria-valuetext={`${formatMediaTime(currentTime)} of ${formatMediaTime(duration)}`}
        data-player-control=""
        data-video-player-timeline=""
        data-scrubbing={scrubbing ? "true" : "false"}
        className="group/slider relative flex h-5 cursor-pointer items-center focus-visible:outline-none focus-visible:after:absolute focus-visible:after:inset-x-0 focus-visible:after:top-1/2 focus-visible:after:h-2.5 focus-visible:after:-translate-y-1/2 focus-visible:after:rounded-full focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-[var(--video-player-accent,#ff7a1a)] aria-disabled:cursor-not-allowed aria-disabled:opacity-55"
        onKeyDown={handleKeyDown}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishPointerInteraction}
        onPointerCancel={cancelPointerInteraction}
        // Something else took the pointer mid-drag (a page gesture around
        // the player), so its lift will not come here: the drag ends now,
        // as a cancelled one does, rather than leaving the video paused for
        // it with the controls hidden.
        onLostPointerCapture={cancelPointerInteraction}
        onPointerEnter={(event) => {
          releaseXRef.current = null;
          previewAtPointer(event);
        }}
        onPointerLeave={() => {
          releaseXRef.current = null;
          if (pointerIdRef.current === null) controller.setPreviewTime(null);
        }}
      >
        <div
          aria-hidden="true"
          data-timeline-visual=""
          className="pointer-events-none absolute inset-0"
        >
          {segments.map((segment, index) => {
            const span = segment.end - segment.start;
            const leadingGap = index === 0 ? 0 : SEGMENT_GAP_PX / 2;
            const trailingGap =
              index === segments.length - 1 ? 0 : SEGMENT_GAP_PX / 2;
            const hovered =
              segmented &&
              previewTime !== null &&
              previewTime >= segment.start &&
              (previewTime < segment.end || index === segments.length - 1);
            return (
              <div
                key={segment.id}
                data-timeline-track=""
                data-timeline-segment={segmented ? "" : undefined}
                data-hovered={hovered ? "true" : undefined}
                className={`${TRACK_CLASS} sm:data-[hovered=true]:h-2.5!`}
                style={{
                  left: `calc(${timeToPositionPercent(segment.start, duration)}% + ${leadingGap}px)`,
                  width: segmented
                    ? `max(1px, calc(${timeToPositionPercent(span, duration)}% - ${leadingGap + trailingGap}px))`
                    : "100%",
                }}
              >
                {bufferedRanges.map((range) => {
                  const start = Math.max(range.start, segment.start);
                  const end = Math.min(range.end, segment.end);
                  if (end <= start) return null;
                  // Keyed by its start alone: a range grows at its end as
                  // the video loads ahead, also while paused, and a key
                  // with the end in it replaced the element each time.
                  // On a lesson page every element added or removed
                  // restyles the page (50 to 70 ms), which dropped frames
                  // of a scroll through the discussions.
                  return (
                    <span
                      key={range.start}
                      data-timeline-buffered-range=""
                      className="absolute inset-y-0 rounded-full bg-white/45"
                      style={{
                        left: `${timeToPositionPercent(start - segment.start, span)}%`,
                        width: `${timeToPositionPercent(end - start, span)}%`,
                      }}
                    />
                  );
                })}
                {shownTime > segment.start || !segmented ? (
                  <span
                    data-timeline-progress=""
                    className="absolute inset-y-0 left-0 rounded-full bg-[var(--video-player-accent,#ff7a1a)]"
                    style={{
                      width: `${timeToPositionPercent(shownTime - segment.start, span)}%`,
                    }}
                  />
                ) : null}
              </div>
            );
          })}

          <span
            aria-hidden="true"
            data-timeline-thumb=""
            className="absolute top-1/2 z-80 size-3 scale-100 rounded-full bg-[var(--video-player-accent,#ff7a1a)] opacity-0 shadow-[0_2px_6px_rgb(0_0_0_/_0.4)] transition-[scale,opacity] duration-200 ease-out group-data-[controls-visible=true]/timeline:opacity-100 [@media(hover:hover)]:group-hover/timeline:scale-[1.5] group-hover/timeline:opacity-100 group-focus-visible/slider:scale-[1.5] group-focus-within/timeline:opacity-100 group-data-[scrubbing=true]/timeline:scale-[1.5] max-sm:group-data-[scrubbing=true]/timeline:scale-[1.25] group-data-[scrubbing=true]/timeline:opacity-100"
            style={{
              left: `${progress}%`,
              transformOrigin: `${progress}% 50%`,
              translate: `${-progress}% -50%`,
            }}
          />
        </div>
      </div>

      {positionedMarkers.map((marker) => (
        <button
          key={marker.id}
          type="button"
          aria-label={
            marker.label ?? `${marker.type} at ${formatMediaTime(marker.time)}`
          }
          title={marker.label}
          className="absolute top-1/2 z-20 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-black/50 bg-white shadow focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          style={{ left: `${marker.positionPercent}%` }}
          data-marker-type={marker.type}
          onClick={() => controller.seekTo(marker.time)}
        />
      ))}
    </div>
  );
}
