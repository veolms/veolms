import { CalendarDotsIcon as CalendarDots } from "@phosphor-icons/react/CalendarDots";
import { ClockIcon as Clock } from "@phosphor-icons/react/Clock";
import { RocketIcon as Rocket } from "@phosphor-icons/react/Rocket";
import { TrophyIcon as Trophy } from "@phosphor-icons/react/Trophy";
import type { ReactNode } from "react";

import { ElevatedCard } from "../components/ElevatedCard";
import { ProgressRing } from "../components/ProgressRing";
import { formatDuration, hairlineClasses } from "./progressFormat";
import { StreakFlame } from "@/profiles/progress/StreakFlame";

/** The milestones the streak card looks forward to, in days. */
const MILESTONES = [50, 100, 365] as const;

const milestonePhrases: Record<(typeof MILESTONES)[number], string> = {
  50: "half-century",
  100: "century club",
  365: "year of dedication",
};

const studyDay = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

/** The current run as a ring, encouragement, and the study's totals. */
export function StreakDetails({
  currentStreak,
  longestStreak,
  lastStudyDate,
  totalSeconds,
}: {
  currentStreak: number;
  longestStreak: number;
  lastStudyDate: string | null;
  totalSeconds: number;
}) {
  const next = MILESTONES.find((days) => days > currentStreak) ?? null;
  const daysToNextMilestone = next ? next - currentStreak : 0;
  const nextPhrase = next !== null ? milestonePhrases[next] : null;
  const ringShare = next ? Math.min(1, currentStreak / next) : 1;
  const encouragement =
    currentStreak === 0
      ? longestStreak > 0
        ? `Your best is ${longestStreak} ${
            longestStreak === 1 ? "day" : "days"
          }. Complete today's goal to start again.`
        : "Complete today's goal to start your streak."
      : next
        ? `Just ${daysToNextMilestone} more ${
            daysToNextMilestone === 1 ? "day" : "days"
          } to reach your ${next}-day ${nextPhrase ?? "milestone"}!`
        : "You've completed a full year of learning. Keep going!";

  return (
    <ElevatedCard
      aria-labelledby="progress-streak-details-title"
      className="flex flex-col p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-orange-500/12 text-orange-400">
          <StreakFlame
            className="size-6 shrink-0 sm:size-6"
            aria-hidden="true"
          />
        </span>
        <h3
          id="progress-streak-details-title"
          className="text-base font-semibold text-(--text)"
        >
          Streak Details
        </h3>
        <span className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[0.62rem] font-semibold text-emerald-500">
          {currentStreak > 0 ? "On Track" : "Get Started"}
        </span>
      </div>

      <div className="mt-5 grid flex-1 items-center gap-5 min-[520px]:grid-cols-[auto_minmax(0,1fr)]">
        <ProgressRing
          share={ringShare}
          stroke={3}
          arcClassName="stroke-emerald-500"
          className="size-36 justify-self-center min-[520px]:size-40 min-[520px]:justify-self-start"
        >
          <span
            role="img"
            aria-label={`${currentStreak} day current streak`}
            className="flex flex-col items-center text-center"
          >
            <StreakFlame
              aria-hidden="true"
              className="text-orange-400 size-8 sm:size-9"
            />
            <span className="mt-1 block text-3xl leading-none font-bold text-(--text) tabular-nums">
              {currentStreak}
            </span>
            <span className="mt-1 block text-[0.68rem] font-semibold text-(--text-secondary)">
              Days
            </span>
            <span className="mt-0.5 block text-[0.58rem] text-(--muted)">
              Current Streak
            </span>
          </span>
        </ProgressRing>

        <p className="flex items-start justify-center gap-1.5 text-[0.84rem] leading-5 font-semibold text-(--text-secondary) min-[520px]:justify-start">
          <Rocket
            size={17}
            weight="fill"
            aria-hidden="true"
            className="mt-1 shrink-0 text-orange-400"
          />
          <span>{encouragement}</span>
        </p>
      </div>

      <div
        className={`mt-5 grid grid-cols-3 gap-2 border-t ${hairlineClasses} pt-4`}
      >
        <StreakStat
          icon={<CalendarDots size={16} weight="fill" />}
          tone="text-sky-400 bg-sky-500/12"
          value={lastStudyDate ? studyDay.format(new Date(lastStudyDate)) : "—"}
          label="Last Study"
        />
        <StreakStat
          icon={<Clock size={16} weight="fill" />}
          tone="text-violet-400 bg-violet-500/12"
          value={formatDuration(totalSeconds)}
          label="Total Study Time"
        />
        <StreakStat
          icon={<Trophy size={16} weight="fill" />}
          tone="text-amber-400 bg-amber-400/12"
          value={`${longestStreak} ${longestStreak === 1 ? "Day" : "Days"}`}
          label="Longest Streak"
        />
      </div>
    </ElevatedCard>
  );
}

function StreakStat({
  icon,
  tone,
  value,
  label,
}: {
  icon: ReactNode;
  tone: string;
  value: string;
  label: string;
}) {
  return (
    <div className="flex min-w-0 flex-col items-center gap-1.5 text-center min-[520px]:flex-row min-[520px]:text-left">
      <span
        aria-hidden="true"
        className={`grid size-8 shrink-0 place-items-center rounded-lg ${tone}`}
      >
        {icon}
      </span>
      <span className="min-w-0">
        <span className="block text-[0.78rem] leading-4 font-semibold text-(--text) tabular-nums">
          {value}
        </span>
        <span className="mt-0.5 block text-[0.6rem] leading-3 text-(--muted)">
          {label}
        </span>
      </span>
    </div>
  );
}

/** The card's stand-in while the summary loads, at the same frame. */
export function StreakDetailsSkeleton() {
  const bone =
    "animate-pulse rounded-lg bg-(--text)/8 motion-reduce:animate-none";
  const roundBone =
    "animate-pulse rounded-full bg-(--text)/8 motion-reduce:animate-none";
  return (
    <ElevatedCard
      as="div"
      aria-hidden="true"
      className="flex flex-col p-4 sm:p-5"
    >
      <div className="flex items-center gap-2">
        <span className={`size-8 shrink-0 rounded-lg ${bone}`} />
        <span className={`h-4 w-32 ${bone}`} />
      </div>
      <div className="mt-5 grid flex-1 items-center gap-5 sm:grid-cols-[auto_minmax(0,1fr)]">
        <span
          className={`size-36 justify-self-center sm:size-40 sm:justify-self-start ${roundBone}`}
        />
        <span className={`h-12 ${bone}`} />
      </div>
      <div className="mt-5 grid grid-cols-3 gap-2">
        <span className={`h-10 ${bone}`} />
        <span className={`h-10 ${bone}`} />
        <span className={`h-10 ${bone}`} />
      </div>
    </ElevatedCard>
  );
}
