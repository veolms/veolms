import { StarIcon as Star } from "@phosphor-icons/react/Star";

import { ElevatedCard } from "../../components/ElevatedCard";
import { formatWeekday } from "../../progress/progressDates";
import { SpotlightLayers } from "./SpotlightLayers";
import { StreakFlame } from "./StreakFlame";
import { StreakFlameOverlay } from "./StreakFlameOverlay";
import { useCardSpotlight } from "./useCardSpotlight";

/** A day of the week on show, with whether it counted towards the streak. */
interface WeekStar {
  date: string;
  qualified: boolean;
}

/**
 * The current-run card: the streak figure, the week's stars and the flame
 * behind them. Each star stands under its weekday, so the days a learner met
 * the streak threshold are the days they light. The card owns the pointer
 * light, so the flame, the spotlight and the rim all answer the same hover.
 */
export function StreakCard({
  currentStreak,
  weekStars,
}: {
  currentStreak: number;
  weekStars: readonly WeekStar[];
}) {
  const weekStreakDays = weekStars.filter((day) => day.qualified).length;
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
        <p className="mt-2 bg-linear-to-r from-amber-200 via-amber-300 to-orange-300 bg-clip-text text-4xl leading-none font-extrabold tracking-tight text-transparent sm:text-5xl [:root[data-theme=light]_&]:from-amber-500 [:root[data-theme=light]_&]:via-amber-600 [:root[data-theme=light]_&]:to-orange-600">
          {currentStreak} Day{currentStreak === 1 ? "" : "s"}
        </p>
        <div
          role="img"
          aria-label={`${weekStreakDays} of 7 streak days this week`}
          className="mt-4 flex items-start gap-1.5"
        >
          {weekStars.map((day) => (
            <span
              key={day.date}
              className="flex min-w-0 flex-col items-center gap-1"
            >
              <Star
                size={24}
                weight={day.qualified ? "fill" : "regular"}
                aria-hidden="true"
                className={
                  day.qualified ? "text-amber-400" : "text-(--text)/20"
                }
              />
              <span className="text-[0.6rem] leading-3 font-medium text-(--muted)">
                {formatWeekday(day.date)}
              </span>
            </span>
          ))}
        </div>
      </div>
    </ElevatedCard>
  );
}
