import { GearIcon as Gear } from "@phosphor-icons/react/Gear";
import { GearSixIcon as GearSix } from "@phosphor-icons/react/GearSix";
import { useRef } from "react";

/** How far a video still being prepared has got, as the server reports it. */
export interface VideoProcessing {
  percent: number;
  /** Null when the server has nothing to base an estimate on yet. */
  secondsLeft: number | null;
}

/** Reads `error.details` of a MEDIA_NOT_READY answer; null when it has none. */
export function readVideoProcessing(details: unknown): VideoProcessing | null {
  const processing = (details as { processing?: unknown } | null | undefined)
    ?.processing as { percent?: unknown; secondsLeft?: unknown } | undefined;
  if (!processing || typeof processing.percent !== "number") return null;
  return {
    percent: processing.percent,
    secondsLeft:
      typeof processing.secondsLeft === "number"
        ? processing.secondsLeft
        : null,
  };
}

export function describeTimeLeft(secondsLeft: number | null): string {
  if (secondsLeft === null) return "This usually takes a few minutes.";
  if (secondsLeft < 60) return "Almost ready.";
  if (secondsLeft < 90 * 60)
    return `About ${Math.ceil(secondsLeft / 60)} min left.`;
  return `About ${Math.round(secondsLeft / 3600)} hr left.`;
}

/**
 * The time left for a video the author is watching being processed: the
 * progress made since this page first saw it, over the time that took. Null
 * until there are at least 15 seconds and some progress to go by, so the
 * screen says "a few minutes" and not a made-up number.
 */
export function useProcessingSecondsLeft(
  percent: number | null,
  active: boolean,
): number | null {
  const first = useRef<{ percent: number; at: number } | null>(null);
  if (!active || percent === null) {
    first.current = null;
    return null;
  }
  first.current ??= { percent, at: Date.now() };
  const elapsedSeconds = (Date.now() - first.current.at) / 1000;
  const gained = percent - first.current.percent;
  if (percent >= 100 || gained <= 0 || elapsedSeconds < 15) return null;
  return Math.max(10, Math.round(((100 - percent) * elapsedSeconds) / gained));
}

/** Two turning gears, drawn where the video would be. */
export function VideoProcessingGears() {
  return (
    <div
      aria-hidden="true"
      className="mx-auto flex items-end justify-center gap-0.5 text-white/85"
    >
      <Gear
        weight="bold"
        className="size-5 animate-spin [animation-direction:reverse] [animation-duration:3s] motion-reduce:animate-none [@container_(min-height:17rem)]:size-9"
      />
      <GearSix
        weight="fill"
        className="size-7 animate-spin [animation-duration:3s] motion-reduce:animate-none [@container_(min-height:17rem)]:size-14"
      />
    </div>
  );
}

/**
 * Covers the author's black preview while the lesson's video is processed:
 * the gears, what is going on, and the time left.
 */
export function VideoProcessingStage({
  secondsLeft,
}: {
  secondsLeft: number | null;
}) {
  return (
    <div className="[container-type:size] absolute inset-0 z-10 grid place-items-center bg-black p-2 text-center text-white">
      <div className="max-w-md space-y-2 [@container_(min-height:17rem)]:space-y-4">
        <VideoProcessingGears />
        <div role="status" className="space-y-1">
          <p className="m-0 text-base font-semibold">Processing this video</p>
          <p className="m-0 text-sm text-white/70">
            {describeTimeLeft(secondsLeft)}
          </p>
        </div>
      </div>
    </div>
  );
}
