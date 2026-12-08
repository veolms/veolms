import { CaretDownIcon as CaretDown } from "@phosphor-icons/react/CaretDown";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { LightbulbIcon as Lightbulb } from "@phosphor-icons/react/Lightbulb";
import type { LearningHistoryDay } from "@veolms/contracts";

import { ElevatedCard } from "../components/ElevatedCard";
import { formatWeekday } from "./progressDates";
import {
  dayStanding,
  formatDuration,
  type DayStanding,
} from "./progressFormat";

const barClasses: Record<DayStanding, string> = {
  none: "bg-(--text)/6",
  under: "bg-(--accent)/35",
  completed: "bg-(--accent)",
  beyond: "bg-emerald-500",
};

/**
 * This week's learning as seven bars, with the goal line left off: the card
 * answers "how much, and did it count", not "how far to go".
 */
export function LearningInsights({
  weekDates,
  dayByDate,
  goalMinutes,
  weekGoals,
  today,
}: {
  weekDates: readonly string[];
  dayByDate: ReadonlyMap<string, LearningHistoryDay>;
  goalMinutes: number;
  weekGoals: number;
  today: string;
}) {
  const tallest = Math.max(
    goalMinutes * 60 * 1.2,
    1,
    ...weekDates.map((date) => dayByDate.get(date)?.seconds ?? 0),
  );

  return (
    <ElevatedCard
      aria-labelledby="progress-insights-title"
      className="flex flex-col p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="flex items-center gap-2.5">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-amber-400/12 text-amber-500">
            <Lightbulb size={18} weight="fill" aria-hidden="true" />
          </span>
          <h3
            id="progress-insights-title"
            className="text-base font-semibold text-(--text)"
          >
            Learning Insights
          </h3>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-lg bg-(--text)/6 px-2.5 py-1.5 text-xs font-semibold text-(--text-secondary)">
          This Week
          <CaretDown size={12} weight="bold" aria-hidden="true" />
        </span>
      </div>

      <div className="mt-5 grid grid-cols-7 gap-1.5 sm:gap-2">
        {weekDates.map((date) => {
          const day = dayByDate.get(date);
          const seconds = day?.seconds ?? 0;
          const standing = dayStanding(day);
          const height =
            seconds > 0 ? Math.max(2, (seconds / tallest) * 100) : 0;
          return (
            <div
              key={date}
              className="flex min-w-0 flex-col items-center"
              aria-label={`${formatWeekday(date)}: ${
                seconds > 0 ? formatDuration(seconds) : "no learning"
              }`}
            >
              <span className="mb-1.5 h-4 truncate text-[0.6rem] leading-none font-semibold text-(--muted) tabular-nums">
                {seconds > 0 ? formatDuration(seconds) : ""}
              </span>
              <span className="flex h-28 w-full items-end justify-center">
                <span
                  style={{ height: `${height}%` }}
                  className={`block w-full max-w-7 rounded-sm ${
                    date === today && seconds > 0
                      ? "bg-emerald-500"
                      : barClasses[standing]
                  }`}
                />
              </span>
              <span
                className={`mt-2 text-[0.68rem] text-(--muted) ${
                  date === today ? "font-semibold text-(--text)" : ""
                }`}
              >
                {formatWeekday(date)}
              </span>
            </div>
          );
        })}
      </div>

      <div className="mt-auto pt-4">
        <p className="flex items-center gap-1.5 text-xs text-(--muted)">
          <Check
            size={14}
            weight="bold"
            aria-hidden="true"
            className="shrink-0 text-emerald-500"
          />
          {weekGoals} of 7 goals completed this week
        </p>
        <div
          aria-hidden="true"
          className="mt-2 h-1 overflow-hidden rounded-full bg-(--text)/10"
        >
          <span
            style={{ width: `${(weekGoals / 7) * 100}%` }}
            className="block h-full rounded-full bg-emerald-500"
          />
        </div>
      </div>
    </ElevatedCard>
  );
}
