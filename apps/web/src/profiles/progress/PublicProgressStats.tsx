import { ClockIcon as Clock } from "@phosphor-icons/react/Clock";
import { StarIcon as Star } from "@phosphor-icons/react/Star";
import { TrophyIcon as Trophy } from "@phosphor-icons/react/Trophy";
import type { CSSProperties, ReactNode } from "react";

import { ElevatedCard } from "../../components/ElevatedCard";
import { GoalRing } from "../../progress/GoalRing";
import { formatDuration, formatGoal } from "../../progress/progressFormat";
import type { PublicProgressShowcase } from "./publicProgressData";
import { SpotlightLayers } from "./SpotlightLayers";
import { StreakCard } from "./StreakCard";
import { useCardSpotlight } from "./useCardSpotlight";

const bestDayFormat = new Intl.DateTimeFormat("en", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

function formatTotalLearning(seconds: number) {
  if (seconds < 60 * 60) return formatDuration(seconds);
  return `${Math.round(seconds / (60 * 60))}h`;
}

function formatBestDayDate(date: string) {
  return bestDayFormat.format(new Date(`${date}T00:00:00Z`));
}

const iconTones = {
  amber: {
    classes:
      "bg-amber-400/15 text-amber-400 shadow-[0_0_24px_rgb(251_191_36/0.18)]",
    accent: "251 191 36",
  },
  green: {
    classes:
      "bg-emerald-500/15 text-emerald-400 shadow-[0_0_24px_rgb(16_185_129/0.18)]",
    accent: "16 185 129",
  },
  violet: {
    classes:
      "bg-violet-500/15 text-violet-400 shadow-[0_0_24px_rgb(139_92_246/0.2)]",
    accent: "167 139 250",
  },
} as const;

/** Each statistic card keeps its icon's colour but a softer light than the streak card. */
const metricSpotlightStyle = {
  "--spotlight-radius": "180px",
  "--spotlight-alpha": "0.1",
  "--spotlight-border-alpha": "0.55",
} as CSSProperties;

/** Today's card is cool like the ring's glow rather than warm like the streak. */
const todaySpotlightStyle = {
  "--spotlight-accent": "45 212 191",
  "--spotlight-radius": "200px",
  "--spotlight-alpha": "0.11",
  "--spotlight-border-alpha": "0.6",
} as CSSProperties;

function MetricCard({
  label,
  icon,
  tone,
  value,
  detail,
  ariaLabel,
}: {
  label: string;
  icon: ReactNode;
  tone: keyof typeof iconTones;
  value: string;
  detail: string;
  ariaLabel?: string;
}) {
  const { spotlightRef, borderRef, ...pointerHandlers } = useCardSpotlight();
  const style = {
    ...metricSpotlightStyle,
    "--spotlight-accent": iconTones[tone].accent,
  } as CSSProperties;

  return (
    <ElevatedCard
      as="div"
      {...pointerHandlers}
      aria-label={ariaLabel}
      style={style}
      className="metric-card spotlight-card relative isolate flex min-w-0 flex-col overflow-hidden p-4"
    >
      <SpotlightLayers spotlightRef={spotlightRef} borderRef={borderRef} />
      <div className="relative z-10 flex items-center gap-3">
        <span
          className={`spotlight-icon metric-icon grid size-11 shrink-0 place-items-center rounded-full sm:size-12 ${iconTones[tone].classes}`}
          aria-hidden="true"
        >
          {icon}
        </span>
        <p className="min-w-0 text-sm font-medium text-(--muted)">{label}</p>
      </div>
      <div className="relative z-10 mt-auto pt-5">
        <p className="text-2xl leading-none font-bold tracking-tight text-(--text) whitespace-nowrap sm:text-3xl">
          {value}
        </p>
        <p className="mt-2 text-sm text-(--muted)">{detail}</p>
      </div>
    </ElevatedCard>
  );
}

/**
 * The figures that open the showcase, laid out as the demo does: today's
 * ring on the left, the current run across the top right, and the three
 * best-of figures beneath it.
 */
export function PublicProgressStats({
  data,
}: {
  data: PublicProgressShowcase;
}) {
  const { spotlightRef, borderRef, ...pointerHandlers } = useCardSpotlight();
  const todayDay = data.dayByDate.get(data.today);
  const todaySeconds = todayDay?.seconds ?? 0;
  const goal = todayDay?.goalMinutes ?? data.goalMinutes;
  // Up to the goal in the accent, the time past it in green: the ring is
  // split by how the day's time divides, so a met goal is a whole circle.
  const goalSeconds = Math.max(1, goal * 60);
  const totalShare = todaySeconds / goalSeconds;
  const beyondGoal = totalShare > 1;
  const todayShare = beyondGoal ? 1 / totalShare : Math.min(1, totalShare);
  const extraShare = beyondGoal ? 1 - 1 / totalShare : 0;

  return (
    <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,2fr)]">
      <ElevatedCard
        as="div"
        {...pointerHandlers}
        style={todaySpotlightStyle}
        className="spotlight-card relative isolate flex min-h-64 flex-col p-5 lg:col-start-1 lg:row-span-2 lg:row-start-1 lg:min-h-0"
      >
        <SpotlightLayers spotlightRef={spotlightRef} borderRef={borderRef} />
        <p className="relative z-10 text-sm font-medium text-(--muted)">
          Today
        </p>
        <div className="relative z-10 flex flex-1 items-center justify-center py-4">
          <GoalRing
            share={todayShare}
            extraShare={extraShare}
            stroke={2}
            tone="accent"
            gradient={false}
            className="size-44 shrink-0 [&>svg]:drop-shadow-[0_0_20px_rgb(45_212_191/0.32)] sm:size-52 lg:size-48 xl:size-52"
          >
            <span className="text-center">
              <span className="block text-2xl leading-none font-bold text-(--text) tabular-nums sm:text-3xl">
                {formatDuration(todaySeconds)}
              </span>
              <span className="mt-2 block text-sm font-medium text-(--muted)">
                of {formatGoal(goal)}
              </span>
            </span>
          </GoalRing>
        </div>
      </ElevatedCard>

      <StreakCard
        currentStreak={data.currentStreak}
        weekStars={data.weekDates.map((date) => ({
          date,
          qualified: data.dayByDate.get(date)?.qualified ?? false,
        }))}
      />

      <div className="grid min-w-0 gap-2 sm:grid-cols-3 md:col-span-2 lg:col-span-1 lg:col-start-2 lg:row-start-2">
        <MetricCard
          label="Longest Streak"
          icon={<Trophy size={24} weight="fill" />}
          tone="amber"
          value={`${data.longestStreak} Day${data.longestStreak === 1 ? "" : "s"}`}
          detail={data.longestStreak > 0 ? "Personal Best" : "No best yet"}
        />
        <MetricCard
          label="Best Study Hour"
          icon={<Star size={24} weight="fill" />}
          tone="green"
          value={data.bestDay ? formatDuration(data.bestDay.seconds) : "—"}
          detail={
            data.bestDay
              ? `on ${formatBestDayDate(data.bestDay.date)}`
              : "No learning yet"
          }
        />
        <MetricCard
          label="Total Learning"
          icon={<Clock size={24} weight="fill" />}
          tone="violet"
          value={formatTotalLearning(data.totalSeconds)}
          detail="Last 12 months"
        />
      </div>
    </div>
  );
}
