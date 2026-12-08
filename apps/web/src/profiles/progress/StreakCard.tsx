import { StarIcon as Star } from "@phosphor-icons/react/Star";

import { ElevatedCard } from "../../components/ElevatedCard";
import { SpotlightLayers } from "./SpotlightLayers";
import { StreakFlame } from "./StreakFlame";
import { StreakFlameOverlay } from "./StreakFlameOverlay";
import { useCardSpotlight } from "./useCardSpotlight";

/**
 * The current-run card: the streak figure, the week's stars and the flame
 * behind them. The card owns the pointer light, so the flame, the spotlight
 * and the rim all answer the same hover.
 */
export function StreakCard({
  currentStreak,
  weekGoals,
}: {
  currentStreak: number;
  weekGoals: number;
}) {
  const { spotlightRef, borderRef, ...pointerHandlers } = useCardSpotlight();

  return (
    <ElevatedCard
      as="div"
      {...pointerHandlers}
      className="spotlight-card group relative isolate flex min-w-0 flex-col overflow-hidden p-5 sm:p-6"
    >
      <SpotlightLayers spotlightRef={spotlightRef} borderRef={borderRef} />
      <StreakFlameOverlay />
      <div className="relative z-10 flex flex-col">
        <div className="flex items-center gap-3">
          <StreakFlame className="spotlight-icon size-10 shrink-0 sm:size-12" />
          <p className="min-w-0 text-sm font-medium text-(--muted)">
            Learning Streak
          </p>
        </div>
        <p className="mt-2 bg-linear-to-r from-amber-200 via-amber-300 to-orange-300 bg-clip-text text-4xl leading-none font-extrabold tracking-tight text-transparent sm:text-5xl">
          {currentStreak} Day{currentStreak === 1 ? "" : "s"}
        </p>
        <div
          role="img"
          aria-label={`${weekGoals} of 7 goals completed this week`}
          className="mt-4 flex items-center gap-1.5"
        >
          {Array.from({ length: 7 }, (_, index) => {
            const filled = index < weekGoals;
            return (
              <Star
                key={index}
                size={24}
                weight={filled ? "fill" : "regular"}
                aria-hidden="true"
                className={filled ? "text-amber-400" : "text-(--text)/20"}
              />
            );
          })}
        </div>
      </div>
    </ElevatedCard>
  );
}
