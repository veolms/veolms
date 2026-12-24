import { PushPinIcon as PushPin } from "@phosphor-icons/react/PushPin";
import { StarIcon as Star } from "@phosphor-icons/react/Star";
import { WarningCircleIcon as WarningCircle } from "@phosphor-icons/react/WarningCircle";
import type { ReactNode } from "react";

import { cn } from "../lib/utils";

/** The time and ticks at a bubble's foot. */
export function BubbleMeta({
  overlay,
  inset = false,
  edited = false,
  pinned = false,
  starred = false,
  time,
  ticks,
  spacer = false,
}: {
  overlay: boolean;
  /** Keep captioned media metadata clear of the bubble's rounded corner. */
  inset?: boolean;
  edited?: boolean;
  pinned?: boolean;
  starred?: boolean;
  time: string;
  ticks: ReactNode;
  /** An invisible copy at the end of the text that keeps its room free. */
  spacer?: boolean;
}) {
  if (spacer) {
    return (
      <span
        aria-hidden="true"
        className={cn(
          "invisible ml-2 inline-flex items-center gap-1 align-baseline text-[0.68rem] leading-none tabular-nums select-none",
          inset && "pr-0.5",
        )}
      >
        {starred ? <Star size={11} /> : null}
        {pinned ? <PushPin size={11} /> : null}
        {edited ? <span>Edited</span> : null}
        <span>{time}</span>
        {ticks}
      </span>
    );
  }
  return (
    <span
      data-meta
      className={cn(
        "float-right -mt-3.5 ml-2 flex items-center gap-1 text-[0.68rem] leading-none tabular-nums",
        overlay
          ? "absolute right-2.5 bottom-2 mt-0 rounded-full bg-black/40 px-1.5 py-0.5 text-white"
          : inset
            ? "relative -top-0.5 mr-2 text-(--muted)"
            : "relative top-1 text-(--muted)",
      )}
    >
      {starred ? <Star size={11} weight="fill" aria-label="Starred" /> : null}
      {pinned ? <PushPin size={11} weight="fill" aria-label="Pinned" /> : null}
      {edited ? <span>Edited</span> : null}
      <span>{time}</span>
      {ticks}
    </span>
  );
}

export function FailedMark() {
  return (
    <WarningCircle
      size={15}
      weight="fill"
      className="text-red-500"
      aria-label="Not sent"
    />
  );
}
