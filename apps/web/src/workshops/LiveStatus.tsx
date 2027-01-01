import type { Icon } from "@phosphor-icons/react";
import { BroadcastIcon as Broadcast } from "@phosphor-icons/react/Broadcast";
import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { CircleHalfIcon as CircleHalf } from "@phosphor-icons/react/CircleHalf";
import { ClockIcon as Clock } from "@phosphor-icons/react/Clock";
import { XCircleIcon as XCircle } from "@phosphor-icons/react/XCircle";

import type { LiveState } from "./liveTimes";

const STATES: Record<LiveState, [string, Icon, string]> = {
  live: ["Live now", Broadcast, "text-emerald-500"],
  soon: ["Starting soon", Clock, "text-[#d99a16] dark:text-[#fbbf24]"],
  upcoming: ["Upcoming", Clock, "text-[#3b82f6] dark:text-[#60a5fa]"],
  draft: ["Draft", CircleHalf, "text-[#d99a16] dark:text-[#fbbf24]"],
  ended: ["Ended", CheckCircle, "text-(--muted)"],
  cancelled: ["Cancelled", XCircle, "text-(--danger)"],
};

export const liveStateWord = (state: LiveState) => STATES[state][0];

/** The state in one word, with its icon: the colour is on the icon only. */
export function LiveStatus({
  state,
  size = 18,
  iconOnly = false,
  wordOnly = false,
}: {
  state: LiveState;
  size?: number;
  iconOnly?: boolean;
  wordOnly?: boolean;
}) {
  const [word, StateIcon, tone] = STATES[state];
  return (
    <>
      {wordOnly ? null : (
        <StateIcon
          size={size}
          weight={
            state === "draft" || state === "cancelled" ? "fill" : "regular"
          }
          aria-hidden="true"
          className={`shrink-0 ${tone}`}
        />
      )}
      {iconOnly ? null : word}
    </>
  );
}
