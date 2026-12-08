import { CalendarDotsIcon as CalendarDots } from "@phosphor-icons/react/CalendarDots";
import type { LearningHistoryDay } from "@veolms/contracts";
import { Fragment, useEffect, useMemo, useRef } from "react";

import { ElevatedCard } from "../../components/ElevatedCard";
import { formatDay } from "../../progress/progressDates";
import { formatDuration } from "../../progress/progressFormat";
import {
  publicActivityLevel,
  publicProgressWeeks,
  type PublicActivityLevel,
} from "./publicProgressData";

const DAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

const activityClasses: Record<PublicActivityLevel, string> = {
  none: "bg-(--text)/6",
  low: "bg-emerald-500/20",
  medium: "bg-emerald-500/40",
  high: "bg-emerald-500/60",
  complete: "bg-emerald-500/85",
  over: "bg-emerald-400",
};

const legend: ReadonlyArray<{
  level: PublicActivityLevel;
  label: string;
}> = [
  { level: "none", label: "No activity" },
  { level: "low", label: "1-49%" },
  { level: "medium", label: "50-74%" },
  { level: "high", label: "75-99%" },
  { level: "complete", label: "100%" },
  { level: "over", label: ">100%" },
];

const monthLabel = new Intl.DateTimeFormat("en", {
  month: "short",
  timeZone: "UTC",
});

function monthOf(date: string) {
  return date.slice(0, 7);
}

function monthName(date: string) {
  return monthLabel.format(new Date(`${date}T00:00:00Z`));
}

/**
 * Twelve months of learning as a small square for each day, the way the
 * public profile shows the streak at a glance. The grid keeps its day shape
 * on a phone and scrolls to the most recent week.
 */
export function LearningActivityGraph({
  dayByDate,
  today,
  graphStart,
  goalMinutes,
  qualifiedDays,
}: {
  dayByDate: ReadonlyMap<string, LearningHistoryDay>;
  today: string;
  graphStart: string;
  goalMinutes: number;
  qualifiedDays: number;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const weeks = useMemo(
    () => publicProgressWeeks(graphStart, today),
    [graphStart, today],
  );
  const labels = useMemo(() => {
    return weeks.map((week, index) => {
      const first = week.find((date): date is string => Boolean(date));
      if (!first) return "";
      const previousFirst = weeks[index - 1]?.find((date): date is string =>
        Boolean(date),
      );
      if (previousFirst && monthOf(previousFirst) === monthOf(first)) {
        return "";
      }
      return monthName(first);
    });
  }, [weeks]);

  useEffect(() => {
    const node = scrollRef.current;
    if (node) node.scrollLeft = node.scrollWidth;
  }, [weeks.length]);

  return (
    <ElevatedCard
      aria-labelledby="public-activity-title"
      className="p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <div className="flex items-center gap-2.5">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-(--accent)/12 text-(--accent)">
            <CalendarDots size={18} weight="fill" aria-hidden="true" />
          </span>
          <h3
            id="public-activity-title"
            className="text-base font-semibold text-(--text)"
          >
            Contribution graph
          </h3>
        </div>
        <div
          className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[0.64rem] text-(--muted)"
          aria-hidden="true"
        >
          {legend.map((item) => (
            <span key={item.level} className="inline-flex items-center gap-1.5">
              <span
                className={`size-2.5 rounded-[2px] ${activityClasses[item.level]}`}
              />
              {item.label}
            </span>
          ))}
        </div>
      </div>

      <p className="mt-3 text-xs text-(--muted)">
        Last 12 months · A square for each day of learning
      </p>

      <div ref={scrollRef} className="mt-4 overflow-x-auto pb-1">
        <div
          className="grid min-w-[700px] gap-x-0.5 gap-y-1"
          style={{
            gridTemplateColumns: `1.45rem repeat(${weeks.length}, minmax(0, 1fr))`,
          }}
        >
          <span aria-hidden="true" />
          {weeks.map((week, index) => (
            <span
              key={`month-${week[0] ?? index}`}
              className="whitespace-nowrap text-[0.6rem] leading-none text-(--muted)"
            >
              {labels[index]}
            </span>
          ))}

          {DAY_LABELS.map((dayLabel, row) => (
            <Fragment key={dayLabel}>
              <span className="pr-1 text-right text-[0.58rem] leading-none text-(--muted)">
                {dayLabel}
              </span>
              {weeks.map((week, column) => {
                const date = week[row];
                if (!date) {
                  return (
                    <span
                      key={`${dayLabel}-${column}`}
                      aria-hidden="true"
                      className="aspect-square rounded-[2px] opacity-0"
                    />
                  );
                }
                const day = dayByDate.get(date);
                const level = publicActivityLevel(day, goalMinutes);
                const seconds = day?.seconds ?? 0;
                return (
                  <span
                    key={date}
                    title={`${formatDay(date)}: ${
                      seconds > 0 ? formatDuration(seconds) : "No activity"
                    }`}
                    className={`aspect-square rounded-[2px] ${activityClasses[level]} transition-[box-shadow] hover:ring-1 hover:ring-(--text)/25`}
                  />
                );
              })}
            </Fragment>
          ))}
        </div>
      </div>

      <div className="mt-3 flex items-center justify-between gap-3 text-[0.7rem] text-(--muted)">
        <p>
          <strong className="font-semibold text-(--text)">
            {qualifiedDays}
          </strong>{" "}
          streak {qualifiedDays === 1 ? "day" : "days"} in the last 12 months
        </p>
        <span>12 months</span>
      </div>
    </ElevatedCard>
  );
}
