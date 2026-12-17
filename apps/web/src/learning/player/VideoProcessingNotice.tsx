import { GearIcon as Gear } from "@phosphor-icons/react/Gear";
import { GearSixIcon as GearSix } from "@phosphor-icons/react/GearSix";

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
