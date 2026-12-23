import { useEffect, type CSSProperties } from "react";
import { usePlayerController } from "../react/context";
import { usePlayerState } from "../react/usePlayerState";
import { usePlayerTheme } from "../themes/PlayerThemeContext";
import {
  MOBILE_SEEK_IDLE_DELAY_MS,
  OUTSIDE_SPEED_NOTICE_DURATION_MS,
  PLAYER_FEEDBACK_DURATION_MS,
} from "./feedbackTiming";
import { VolumeLevelIcon, getVolumeLevel } from "./VolumeLevelIcon";
import { usePlayerMobileInteraction } from "../react/PlayerInteractionMode";

export function PlayerHud() {
  const controller = usePlayerController();
  const mobileInteraction = usePlayerMobileInteraction();
  const hud = usePlayerState(({ ui }) => ui.hud);
  const { icons } = usePlayerTheme();

  useEffect(() => {
    if (!hud) return undefined;
    const durationMs =
      hud.variant === "mobile-seek"
        ? MOBILE_SEEK_IDLE_DELAY_MS
        : hud.variant === "outside-speed" || hud.variant === "playback-notice"
          ? OUTSIDE_SPEED_NOTICE_DURATION_MS
          : PLAYER_FEEDBACK_DURATION_MS;
    const timer = setTimeout(() => controller.clearHud(hud.id), durationMs);
    return () => clearTimeout(timer);
  }, [controller, hud]);

  if (!hud) return null;
  // Shown wherever a double tap seeks (the phone layout, a finger on a
  // tablet, the mini player), and for the arrow keys everywhere: the same
  // side, the same running total.
  if (
    (hud.variant === "mobile-seek" || hud.variant === "keyboard-seek") &&
    hud.direction
  ) {
    const backward = hud.direction < 0;
    const seconds = hud.text.replace(/[+−]/u, "");
    const touch = hud.variant === "mobile-seek";

    return (
      <div
        key={hud.id}
        aria-label={`Seek ${backward ? "backward" : "forward"} ${seconds} seconds`}
        aria-atomic="true"
        aria-live="polite"
        className="pointer-events-none absolute inset-0 z-30 overflow-hidden"
        data-player-hud-direction={backward ? "backward" : "forward"}
        data-player-hud-variant={hud.variant}
        role="status"
      >
        {touch ? (
          // A double tap, as YouTube's phone app shows it: a soft half
          // circle on that side, three arrows lighting up one after the
          // other, and "10 seconds" under them.
          <div
            className={`absolute inset-y-0 flex w-[42%] animate-[video-player-seek-ripple_850ms_ease-out_forwards] flex-col items-center justify-center gap-2 bg-white/12 motion-reduce:animate-none ${
              backward
                ? "left-0 rounded-r-[50%_50%] pr-[6%]"
                : "right-0 rounded-l-[50%_50%] pl-[6%]"
            }`}
            aria-hidden="true"
            data-player-mobile-seek-feedback=""
            data-player-mobile-seek-total={hud.text}
          >
            <SeekArrows backward={backward} shape="triangle" />
            <span className="text-sm leading-none font-medium whitespace-nowrap tabular-nums text-white drop-shadow-[0_1px_3px_rgb(0_0_0/0.6)]">
              {seconds} seconds
            </span>
          </div>
        ) : (
          // An arrow key, as YouTube's desktop player shows it: arrows and
          // "−5" near that edge, over the picture, no backdrop.
          <div
            className={`absolute top-1/2 flex -translate-y-1/2 animate-[video-player-seek-label_850ms_ease-out_forwards] items-center gap-2 text-lg leading-none font-semibold whitespace-nowrap tabular-nums text-white drop-shadow-[0_1px_4px_rgb(0_0_0/0.75)] motion-reduce:animate-none sm:text-xl ${
              backward ? "left-[6%] flex-row" : "right-[6%] flex-row-reverse"
            }`}
            aria-hidden="true"
            data-player-mobile-seek-feedback=""
            data-player-mobile-seek-total={hud.text}
          >
            <SeekArrows backward={backward} shape="chevron" />
            <span>{hud.text}</span>
          </div>
        )}
      </div>
    );
  }
  if (hud.variant === "playback-rate" && hud.direction) {
    if (mobileInteraction) return null;
    const Icon = hud.direction < 0 ? icons.speedDecrease : icons.speedIncrease;
    const durationStyle = {
      "--video-player-playback-feedback-duration": `${PLAYER_FEEDBACK_DURATION_MS}ms`,
    } as CSSProperties;

    return (
      <div
        key={hud.id}
        aria-atomic="true"
        aria-live="polite"
        className="pointer-events-none absolute inset-0 z-30"
        data-player-hud-variant="playback-rate"
        role="status"
      >
        <div className="absolute top-[14%] left-1/2 -translate-x-1/2">
          <span
            className="grid min-h-11 min-w-20 place-items-center rounded-lg border border-(--video-player-control-border) bg-(--video-player-control-surface) px-4 py-2 text-center text-xl leading-none font-medium tabular-nums text-(--video-player-control-text) shadow-(--video-player-control-shadow) lg:text-2xl"
            data-playback-feedback-duration={PLAYER_FEEDBACK_DURATION_MS}
            data-playback-feedback-surface=""
            data-player-playback-rate={hud.text}
            style={durationStyle}
          >
            {hud.text}
          </span>
        </div>
        <div
          className="absolute inset-0 grid place-items-center"
          aria-hidden="true"
        >
          <span
            className="grid size-20 place-items-center rounded-full border border-(--video-player-control-border) bg-(--video-player-control-surface) text-(--video-player-control-text) shadow-(--video-player-control-shadow) lg:size-22"
            data-playback-feedback-duration={PLAYER_FEEDBACK_DURATION_MS}
            data-playback-feedback-surface=""
            style={durationStyle}
          >
            <Icon
              active
              aria-hidden="true"
              className="size-10 lg:size-11"
              data-player-playback-rate-icon={
                hud.direction < 0 ? "decrease" : "increase"
              }
              size={44}
            />
          </span>
        </div>
      </div>
    );
  }
  if (hud.variant === "swipe-brightness" || hud.variant === "swipe-volume") {
    const isBrightness = hud.variant === "swipe-brightness";
    const level = Math.min(1, Math.max(0, hud.level ?? 0));
    const volumeLevel = getVolumeLevel(level);

    return (
      <div
        key={hud.id}
        aria-atomic="true"
        aria-label={`${isBrightness ? "Brightness" : "Volume"} ${hud.text}`}
        aria-live="polite"
        className="pointer-events-none absolute inset-0 z-30"
        data-player-hud-variant={hud.variant}
        role="status"
      >
        <div
          className="absolute top-[14%] left-1/2 -translate-x-1/2"
          aria-hidden="true"
        >
          <span
            className="flex items-center gap-2.5 rounded-full border border-(--video-player-control-border) bg-(--video-player-control-surface) px-3.5 py-2 text-sm leading-none font-semibold whitespace-nowrap tabular-nums text-(--video-player-control-text) shadow-(--video-player-control-shadow)"
            data-player-swipe-hud-pill=""
          >
            {isBrightness ? (
              <BrightnessIcon level={level} />
            ) : (
              <VolumeLevelIcon
                active
                aria-hidden="true"
                className="size-4.5 shrink-0"
                level={volumeLevel}
                size={18}
              />
            )}
            <span className="h-1.5 w-18 overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--video-player-control-text)_25%,transparent)]">
              <span
                className="block h-full rounded-full bg-(--video-player-control-text) transition-[width] duration-75 motion-reduce:transition-none"
                style={{ width: `${Math.round(level * 100)}%` }}
              />
            </span>
            <span className="min-w-[3ch] text-right">{hud.text}</span>
          </span>
        </div>
      </div>
    );
  }
  if (hud.variant === "volume") {
    // On a phone the volume pill's own slider shows the level, and the
    // pill, open at the top of the player, would cover this one.
    if (mobileInteraction) return null;
    const level = getVolumeLevel(hud.level ?? 0);

    return (
      <div
        key={hud.id}
        aria-atomic="true"
        aria-label={`Volume ${hud.text}`}
        aria-live="polite"
        className="pointer-events-none absolute inset-0 z-30"
        data-player-hud-variant="volume"
        data-player-volume-level={level}
        role="status"
      >
        {/* The level, on a see-through dark pill at the top. */}
        <div
          className="absolute top-[12%] left-1/2 -translate-x-1/2"
          aria-hidden="true"
        >
          <span
            className="flex items-center gap-2 rounded-full bg-black/45 py-1.5 pr-3.5 pl-3 text-base leading-none font-semibold whitespace-nowrap tabular-nums text-white lg:text-lg"
            data-player-volume-text={hud.text}
          >
            <VolumeLevelIcon
              active
              aria-hidden="true"
              className="size-5"
              level={level}
              size={20}
            />
            {hud.text}
          </span>
        </div>
      </div>
    );
  }
  if (hud.variant === "outside-speed") {
    return (
      <div
        key={hud.id}
        aria-atomic="true"
        aria-live="polite"
        className="pointer-events-none absolute inset-0 z-30"
        data-player-hud-variant="outside-speed"
        role="status"
      >
        <div className="absolute top-[12%] left-1/2 flex w-max max-w-[calc(100%-2rem)] -translate-x-1/2 flex-col gap-1 rounded-(--video-player-control-radius) border border-(--video-player-control-border) bg-(--video-player-control-surface) px-4 py-2.5 text-center text-(--video-player-control-text) shadow-(--video-player-control-shadow) backdrop-blur-sm">
          <span className="text-sm font-semibold">
            Speed changed to {hud.text} outside the player
          </span>
          <span className="text-xs opacity-80">
            A browser extension may be controlling video speed. Turn it off for
            this site to use the player&apos;s speed.
          </span>
        </div>
      </div>
    );
  }
  // What the player did on its own (a decode-error recovery), in the same
  // card as the speed set outside the player (team, 23 Nov 2026).
  if (hud.variant === "playback-notice") {
    return (
      <div
        key={hud.id}
        aria-atomic="true"
        aria-live="polite"
        className="pointer-events-none absolute inset-0 z-30"
        data-player-hud-variant="playback-notice"
        role="status"
      >
        <div className="absolute top-[12%] left-1/2 flex w-max max-w-[calc(100%-2rem)] -translate-x-1/2 flex-col gap-1 rounded-(--video-player-control-radius) border border-(--video-player-control-border) bg-(--video-player-control-surface) px-4 py-2.5 text-center text-(--video-player-control-text) shadow-(--video-player-control-shadow) backdrop-blur-sm">
          <span className="text-sm font-semibold">{hud.text}</span>
          {hud.detail ? (
            <span className="text-xs opacity-80">{hud.detail}</span>
          ) : null}
        </div>
      </div>
    );
  }
  if (hud.variant === "temporary-speed") {
    return (
      <div
        key={hud.id}
        aria-atomic="true"
        aria-live="polite"
        className="pointer-events-none absolute inset-0 z-30"
        data-player-hud-variant="temporary-speed"
        role="status"
      >
        <span className="absolute top-[22%] left-1/2 -translate-x-1/2 animate-[video-player-hud_850ms_ease-out_forwards] rounded-(--video-player-control-radius) border border-(--video-player-control-border) bg-(--video-player-control-surface) px-4 py-2 text-sm font-semibold whitespace-nowrap text-(--video-player-control-text) shadow-(--video-player-control-shadow) motion-reduce:animate-none">
          {hud.text}
        </span>
      </div>
    );
  }

  return (
    <div
      key={hud.id}
      className="pointer-events-none absolute inset-0 z-30 grid place-items-center"
      role="status"
      aria-live="polite"
    >
      <span className="animate-[video-player-hud_850ms_ease-out_forwards] rounded-(--video-player-control-radius) border border-(--video-player-control-border) bg-(--video-player-control-surface) px-4 py-2 text-sm font-semibold text-(--video-player-control-text) shadow-(--video-player-control-shadow) motion-reduce:animate-none">
        {hud.text}
      </span>
    </div>
  );
}

const SEEK_ARROW_STEP_MS = 120;

/**
 * Three arrows that light up one after the other in the seek's direction,
 * as YouTube's do: chevrons for the arrow keys, filled triangles for a
 * double tap.
 */
function SeekArrows({
  backward,
  shape,
}: {
  backward: boolean;
  shape: "chevron" | "triangle";
}) {
  const triangle = shape === "triangle";
  return (
    <span
      className={`flex items-center ${triangle ? "gap-0" : "-space-x-1.5"}`}
      data-player-seek-arrows={shape}
    >
      {[0, 1, 2].map((index) => {
        // The arrow nearest the middle lights first.
        const order = backward ? 2 - index : index;
        return (
          <svg
            key={index}
            aria-hidden="true"
            className={`animate-[video-player-seek-arrow_720ms_linear_infinite] opacity-30 motion-reduce:animate-none motion-reduce:opacity-100 ${
              triangle ? "size-4.5" : "size-5 sm:size-6"
            } ${backward ? "rotate-180" : ""}`}
            style={{ animationDelay: `${order * SEEK_ARROW_STEP_MS}ms` }}
            viewBox="0 0 24 24"
          >
            {triangle ? (
              <path d="M6 4.5v15L19 12z" fill="currentColor" />
            ) : (
              <path
                d="m9 5 7 7-7 7"
                fill="none"
                stroke="currentColor"
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="2.75"
              />
            )}
          </svg>
        );
      })}
    </span>
  );
}

function BrightnessIcon({ level }: { level: number }) {
  const high = level >= 0.55;
  return (
    <svg
      aria-hidden="true"
      className="size-4.5 shrink-0"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="2"
      viewBox="0 0 24 24"
    >
      <circle cx="12" cy="12" r={high ? 4 : 3.5} />
      <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
    </svg>
  );
}
