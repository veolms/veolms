import { CalendarDotsIcon as CalendarDots } from "@phosphor-icons/react/CalendarDots";
import { CaretDownIcon as CaretDown } from "@phosphor-icons/react/CaretDown";
import { ChartLineUpIcon as ChartLineUp } from "@phosphor-icons/react/ChartLineUp";
import { ClockIcon as Clock } from "@phosphor-icons/react/Clock";
import type { LearningHistoryDay } from "@veolms/contracts";
import { TrendChart } from "@veolms/analytics-ui";
import { useMemo, useState } from "react";

import { ElevatedCard } from "../components/ElevatedCard";
import { ProgressRing } from "../components/ProgressRing";
import { dayOfMonth, formatWeekday } from "./progressDates";
import { dayStanding, formatDuration, hairlineClasses } from "./progressFormat";

type Period = "this-week" | "last-week" | "this-month" | "last-month";

const PERIODS: ReadonlyArray<{ value: Period; label: string }> = [
  { value: "this-week", label: "This Week" },
  { value: "last-week", label: "Last Week" },
  { value: "this-month", label: "This Month" },
  { value: "last-month", label: "Last Month" },
];

/** Seconds learned across the given days. */
function secondsAcross(
  dates: readonly string[],
  dayByDate: ReadonlyMap<string, LearningHistoryDay>,
) {
  return dates.reduce(
    (total, date) => total + (dayByDate.get(date)?.seconds ?? 0),
    0,
  );
}

/** How many of the given days reached their daily goal. */
function goalsAcross(
  dates: readonly string[],
  dayByDate: ReadonlyMap<string, LearningHistoryDay>,
) {
  return dates.reduce((count, date) => {
    const standing = dayStanding(dayByDate.get(date));
    return standing === "completed" || standing === "beyond"
      ? count + 1
      : count;
  }, 0);
}

/**
 * The selected period's learning as an area chart, with the total time and
 * the share of days that reached their daily goal. Weeks are drawn Monday to
 * Sunday; a month is drawn day by day, the whole month through.
 */
export function StreakOverview({
  weekDates,
  lastWeekDates,
  monthDates,
  lastMonthDates,
  dayByDate,
  today,
}: {
  weekDates: readonly string[];
  lastWeekDates: readonly string[];
  monthDates: readonly string[];
  lastMonthDates: readonly string[];
  dayByDate: ReadonlyMap<string, LearningHistoryDay>;
  /** The learner's today: nothing after it is plotted. */
  today: string;
}) {
  const [period, setPeriod] = useState<Period>("this-week");
  const periodLabel =
    PERIODS.find((entry) => entry.value === period)?.label ?? "This Week";
  const isMonth = period === "this-month" || period === "last-month";
  const dates =
    period === "last-week"
      ? lastWeekDates
      : period === "last-month"
        ? lastMonthDates
        : period === "this-month"
          ? monthDates
          : weekDates;
  const totalSeconds = secondsAcross(dates, dayByDate);
  const goalsCompleted = goalsAcross(dates, dayByDate);
  const goalShare = dates.length > 0 ? goalsCompleted / dates.length : 0;

  const tracksToday = period === "this-week" || period === "this-month";
  const chartData = useMemo(
    () =>
      dates.map((date) => ({
        // The week reads Monday to Sunday; a month reads by day number.
        label: isMonth ? String(dayOfMonth(date)) : formatWeekday(date),
        // This week and this month keep their whole x-axis but leave the
        // days after today as gaps, so nothing is plotted for them.
        value:
          tracksToday && date > today
            ? null
            : (dayByDate.get(date)?.seconds ?? 0) / 60,
      })),
    [dates, dayByDate, isMonth, tracksToday, today],
  );

  return (
    <ElevatedCard
      aria-labelledby="progress-streak-overview-title"
      className="flex flex-col p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="flex items-center gap-2.5">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-emerald-500/12 text-emerald-400">
            <ChartLineUp size={18} weight="bold" aria-hidden="true" />
          </span>
          <h3
            id="progress-streak-overview-title"
            className="text-base font-semibold text-(--text)"
          >
            Streak Overview
          </h3>
        </div>
        <label className="relative inline-flex items-center">
          <span className="sr-only">Period</span>
          <select
            value={period}
            onChange={(event) => setPeriod(event.target.value as Period)}
            className="h-8 cursor-pointer appearance-none rounded-lg bg-(--text)/6 py-1 pr-7 pl-2.5 text-xs font-semibold text-(--text-secondary) transition-colors hover:bg-(--text)/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)"
          >
            {PERIODS.map((entry) => (
              <option key={entry.value} value={entry.value}>
                {entry.label}
              </option>
            ))}
          </select>
          <CaretDown
            size={12}
            weight="bold"
            aria-hidden="true"
            className="pointer-events-none absolute right-2.5"
          />
        </label>
      </div>

      <div className="mt-4 min-h-0">
        <TrendChart
          data={totalSeconds > 0 ? chartData : []}
          height={188}
          name="Study time"
          highlightMax
          showPoints
          showAllXTicks={!isMonth}
          emptyMessage={
            period === "last-month"
              ? "No learning recorded last month."
              : `No learning recorded in ${periodLabel.toLowerCase()} yet.`
          }
          yTickFormatter={(value) => `${Math.round(value)}m`}
          valueFormatter={(value) => formatDuration(value * 60)}
        />
      </div>

      <div className="mt-auto grid gap-2 pt-4 min-[560px]:grid-cols-2">
        <div className="flex min-w-0 items-center gap-2.5 rounded-xl bg-(--text)/4 p-2.5">
          <span
            aria-hidden="true"
            className="grid size-8 shrink-0 place-items-center rounded-lg bg-violet-500/12 text-violet-400"
          >
            <Clock size={16} weight="fill" />
          </span>
          <span className="min-w-0">
            <span className="block text-sm leading-4 font-semibold text-(--text) tabular-nums">
              {formatDuration(totalSeconds)}
            </span>
            <span className="mt-0.5 block text-[0.62rem] leading-3 text-(--muted)">
              {periodLabel}
            </span>
          </span>
        </div>
        <div className="flex min-w-0 items-center gap-2.5 rounded-xl bg-(--text)/4 p-2.5">
          <ProgressRing
            share={goalShare}
            stroke={4}
            arcClassName="stroke-emerald-500"
            className="size-9 shrink-0"
          >
            <span className="text-[0.52rem] font-bold text-(--text) tabular-nums">
              {Math.round(goalShare * 100)}%
            </span>
          </ProgressRing>
          <span className="min-w-0">
            <span className="block text-sm leading-4 font-semibold text-(--text) tabular-nums">
              {goalsCompleted} / {dates.length} days
            </span>
            <span className="mt-0.5 block text-[0.62rem] leading-3 text-(--muted)">
              Daily Goal
            </span>
          </span>
        </div>
      </div>

      <p
        className={`mt-3 border-t ${hairlineClasses} pt-3 text-[0.62rem] text-(--muted)`}
      >
        <CalendarDots
          size={12}
          weight="fill"
          aria-hidden="true"
          className="mr-1 inline-block align-[-2px]"
        />
        A day counts when it meets its daily goal.
      </p>
    </ElevatedCard>
  );
}
