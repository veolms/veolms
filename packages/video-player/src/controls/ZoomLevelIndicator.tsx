import { useEffect, useRef, type RefObject } from "react";
import { usePlayerController } from "../react/context";
import { usePlayerState } from "../react/usePlayerState";
import { usePlayerMobileInteraction } from "../react/PlayerInteractionMode";
import { classNames } from "../utils/classNames";

const FEEDBACK_RESET_CONTROLS_DELAY_MS = 1_000;

/**
 * The zoom's type, sized for "2.35×" to sit inside its key in every
 * theme's face (a monospace one included: the key widens a little before
 * the number would touch its edges). Forced: the app's `button { font:
 * inherit }` outranks Tailwind's type utilities on a button, which had the
 * number at the page's 16px.
 */
const ZOOM_LABEL_TYPE_CLASS = "!leading-none !font-medium !tabular-nums";

/**
 * Keeps the button at the top of the part of the video that can still be
 * seen: when the page has scrolled the video's top away, the button follows
 * the edge down, and once the video is gone altogether it is hidden too.
 */
function useStickToVisibleTop(
  buttonRef: RefObject<HTMLButtonElement | null>,
  active: boolean,
) {
  useEffect(() => {
    const button = buttonRef.current;
    if (!active || !button) return undefined;
    const root = button.closest<HTMLElement>("[data-video-player-root]");
    if (!root) return undefined;
    let frame = 0;
    const clipTopOf = (element: HTMLElement) => {
      for (
        let parent = element.parentElement;
        parent;
        parent = parent.parentElement
      ) {
        if (
          /(auto|scroll|hidden|clip)/.test(getComputedStyle(parent).overflowY)
        ) {
          return parent.getBoundingClientRect().top;
        }
      }
      return 0;
    };
    const place = () => {
      frame = 0;
      const video = root.getBoundingClientRect();
      const clipTop = Math.max(0, clipTopOf(root));
      const room = video.height - button.offsetHeight - 16;
      const offset = Math.max(0, Math.min(room, clipTop - video.top));
      button.style.translate = offset > 0 ? `0 ${offset}px` : "";
      button.style.visibility = video.bottom <= clipTop + 1 ? "hidden" : "";
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(place);
    };
    place();
    window.addEventListener("scroll", schedule, {
      capture: true,
      passive: true,
    });
    window.addEventListener("resize", schedule);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule, { capture: true });
      window.removeEventListener("resize", schedule);
      button.style.translate = "";
      button.style.visibility = "";
    };
  }, [buttonRef, active]);
}

export interface ZoomLevelIndicatorProps {
  className?: string;
  variant?: "control" | "feedback";
}

function formatZoom(scale: number): string {
  return `${Number(scale.toFixed(2))}×`;
}

export function ZoomLevelIndicator({
  className,
  variant = "control",
}: ZoomLevelIndicatorProps) {
  const controller = usePlayerController();
  const mobileInteraction = usePlayerMobileInteraction();
  const controlsRevealTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const {
    controlsVisible,
    feedbackVisible,
    fillScale,
    fullscreen,
    snap,
    scale,
  } = usePlayerState(
    ({ ui }) => ({
      controlsVisible: ui.controlsVisible,
      feedbackVisible: ui.zoom.feedbackVisible,
      fullscreen: ui.fullscreen,
      snap: ui.zoom.snap,
      scale: ui.zoom.scale,
      fillScale: ui.zoom.fillScale,
    }),
    (left, right) =>
      left.controlsVisible === right.controlsVisible &&
      left.feedbackVisible === right.feedbackVisible &&
      left.fullscreen === right.fullscreen &&
      left.snap === right.snap &&
      left.scale === right.scale &&
      left.fillScale === right.fillScale,
  );
  const feedback = variant === "feedback";
  // No number from the original size up to filling the player: that stretch
  // is named by the snap words, which the number would be drawn over.
  const zoomedPastFill = scale > fillScale + 0.005;
  const visible = feedback
    ? feedbackVisible && !controlsVisible
    : controlsVisible && zoomedPastFill;
  const buttonRef = useRef<HTMLButtonElement>(null);
  useStickToVisibleTop(buttonRef, visible && zoomedPastFill);

  useEffect(
    () => () => {
      if (controlsRevealTimerRef.current !== null) {
        clearTimeout(controlsRevealTimerRef.current);
      }
    },
    [],
  );

  const resetZoom = () => {
    controller.resetZoom();
    if (!feedback) return;
    controller.setControlsVisible(false);
    if (controlsRevealTimerRef.current !== null) {
      clearTimeout(controlsRevealTimerRef.current);
    }
    controlsRevealTimerRef.current = setTimeout(() => {
      controlsRevealTimerRef.current = null;
      const zoom = controller.getSnapshot().ui.zoom;
      if (!zoom.gestureActive && zoom.scale <= 1.001) {
        controller.setControlsVisible(true);
      }
    }, FEEDBACK_RESET_CONTROLS_DELAY_MS);
  };

  if (!visible) return null;
  const label = formatZoom(scale);

  if (!feedback) {
    return (
      <button
        type="button"
        ref={buttonRef}
        className={classNames(
          "pointer-events-auto inline-grid h-14 min-w-14 shrink-0 touch-manipulation place-items-center rounded-full bg-(--video-player-control-surface) px-0.5 text-(--video-player-control-text) shadow-(--video-player-control-shadow) transition-colors hover:bg-(--video-player-control-surface-hover) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--video-player-control-text) motion-reduce:transition-none sm:h-14 sm:min-w-14",
          ZOOM_LABEL_TYPE_CLASS,
          "!text-[16px]",
          mobileInteraction && "!h-14 !min-w-14",
          className,
        )}
        aria-label={`Reset video zoom from ${label} to 1×`}
        data-player-zoom-indicator="control"
        onClick={resetZoom}
      >
        {label}
      </button>
    );
  }

  const resetButton = zoomedPastFill ? (
    <button
      type="button"
      ref={buttonRef}
      className={classNames(
        "pointer-events-auto grid h-14 min-w-14 touch-manipulation place-items-center rounded-full bg-(--video-player-control-surface) px-0.5 text-(--video-player-control-text) shadow-(--video-player-control-shadow) transition-colors before:absolute before:-inset-0.5 before:rounded-full hover:bg-(--video-player-control-surface-hover) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--video-player-control-text) motion-reduce:transition-none",
        fullscreen
          ? "absolute top-2 left-1/2 z-50 -translate-x-1/2"
          : "relative",
        ZOOM_LABEL_TYPE_CLASS,
        "!text-[16px]",
        className,
      )}
      aria-label={`Reset video zoom from ${label} to 1×`}
      data-player-controls-reveal="delayed"
      data-player-zoom-indicator="feedback"
      data-player-zoom-reset=""
      onClick={resetZoom}
    >
      {label}
    </button>
  ) : null;

  // In the page, at the top in the middle and on its own: a phone's edge
  // panels (Vivo's sidebar, at the right edge) take a touch in the corner
  // before the page sees it, and the page's picture only ever snaps back to
  // its original size, which needs no word (the user's calls).
  if (!fullscreen) {
    return (
      resetButton && (
        <div className="pointer-events-none absolute top-2 left-1/2 z-50 -translate-x-1/2">
          {resetButton}
        </div>
      )
    );
  }

  return (
    <>
      {snap ? (
        // Said near the top of the picture as it snaps, as YouTube's app
        // does.
        <span
          role="status"
          className="pointer-events-none absolute top-[11%] left-1/2 z-50 -translate-x-1/2 rounded-lg bg-black/60 px-4 py-2.5 text-base leading-tight font-medium whitespace-nowrap text-white motion-safe:animate-in motion-safe:fade-in"
          data-player-zoom-snap-label={snap}
        >
          {snap === "fill" ? "Zoomed to fill" : "Original"}
        </span>
      ) : null}
      {resetButton}
    </>
  );
}
