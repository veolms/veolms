import { type ReactNode, useEffect } from "react";

import { usePlayerController } from "../react/context";
import { usePlayerState } from "../react/usePlayerState";
import { formatPlaybackRate } from "../playback/playbackRates";

/**
 * Says over a fast video that keeps standing still (`playbackstrain`) that
 * the device, or with nothing downloaded ahead its connection, may not keep
 * up with the speed, and offers half of it. It stays, unlike the HUD's messages, until
 * the learner takes the slower speed, dismisses it, or slows down. The video
 * plays on under it, so it is a card at the top, not a cover.
 */
export function PlaybackStrainNotice() {
  const controller = usePlayerController();
  const notice = usePlayerState(({ ui }) => ui.strainNotice);
  // The message that a speed was set from outside the player sits in the
  // same place and goes after a few seconds: this one waits for it.
  const outsideSpeedShown = usePlayerState(
    ({ ui }) => ui.hud?.variant === "outside-speed",
  );
  if (!notice || outsideSpeedShown) return null;
  const rate = formatPlaybackRate(notice.rate);
  const suggested = formatPlaybackRate(notice.suggestedRate);

  return (
    <NoticeCard
      detail={
        notice.cause === "device"
          ? "Your device may not keep up at this speed."
          : "Your connection or device may not keep up at this speed."
      }
      title={`Playback keeps pausing at ${rate}`}
    >
      <NoticeButton primary onClick={() => controller.acceptStrainNotice()}>
        Play at {suggested}
      </NoticeButton>
      <NoticeButton onClick={() => controller.dismissStrainNotice()}>
        Dismiss
      </NoticeButton>
    </NoticeCard>
  );
}

/** Long enough to read it and press, as nothing else closes it. */
const QUALITY_NOTICE_MS = 20_000;

/**
 * Says that the device does not keep up with the quality picked by hand
 * (`pickedqualitystrain`) and offers Auto. The pick is the learner's: it
 * stays until they press, and the notice goes by itself. The notice about the
 * speed goes first.
 */
export function PickedQualityNotice() {
  const controller = usePlayerController();
  const notice = usePlayerState(({ ui }) => ui.qualityNotice);
  const waits = usePlayerState(
    ({ ui }) => ui.strainNotice !== null || ui.hud?.variant === "outside-speed",
  );
  const shown = notice !== null && !waits;
  useEffect(() => {
    if (!shown) return;
    const timer = setTimeout(
      () => controller.dismissQualityNotice(),
      QUALITY_NOTICE_MS,
    );
    return () => clearTimeout(timer);
  }, [controller, shown]);
  if (!shown) return null;

  return (
    <NoticeCard
      detail="Your device may not keep up with this quality."
      title={`${notice.height}p is not playing smoothly`}
    >
      <NoticeButton primary onClick={() => controller.selectQuality(null)}>
        Switch to Auto
      </NoticeButton>
    </NoticeCard>
  );
}

function NoticeCard({
  children,
  detail,
  title,
}: {
  children: ReactNode;
  detail: string;
  title: string;
}) {
  return (
    <div
      aria-atomic="true"
      aria-live="polite"
      className="pointer-events-none absolute inset-0 z-30"
      data-player-strain-notice=""
      role="status"
    >
      <div
        className="pointer-events-auto absolute top-[12%] left-1/2 flex w-max max-w-[calc(100%-2rem)] -translate-x-1/2 flex-col items-center gap-2 rounded-(--video-player-control-radius) border border-(--video-player-control-border) bg-(--video-player-control-surface) px-4 py-2.5 text-center text-(--video-player-control-text) shadow-(--video-player-control-shadow) backdrop-blur-sm"
        // Pressed here, the video under it is not.
        onClick={(event) => event.stopPropagation()}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <div className="flex flex-col gap-1">
          <span className="text-sm font-semibold">{title}</span>
          <span className="text-xs opacity-80">{detail}</span>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2">
          {children}
        </div>
      </div>
    </div>
  );
}

function NoticeButton({
  children,
  onClick,
  primary = false,
}: {
  children: ReactNode;
  onClick: () => void;
  primary?: boolean;
}) {
  return (
    <button
      type="button"
      className={`inline-flex min-h-8 items-center rounded-lg px-3 py-1 text-xs font-semibold whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${
        primary
          ? "bg-white text-black hover:bg-white/85"
          : "border border-white/50 bg-black/35 text-white hover:border-white/80 hover:bg-white/15"
      }`}
      onClick={onClick}
    >
      {children}
    </button>
  );
}
