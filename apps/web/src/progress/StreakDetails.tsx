import { ArrowRightIcon as ArrowRight } from "@phosphor-icons/react/ArrowRight";
import { CalendarDotsIcon as CalendarDots } from "@phosphor-icons/react/CalendarDots";
import { CrownIcon as Crown } from "@phosphor-icons/react/Crown";
import { FireIcon as Fire } from "@phosphor-icons/react/Fire";
import { RocketIcon as Rocket } from "@phosphor-icons/react/Rocket";
import { StarIcon as Star } from "@phosphor-icons/react/Star";
import { TrophyIcon as Trophy } from "@phosphor-icons/react/Trophy";

import { ElevatedCard } from "../components/ElevatedCard";
import { ProgressRing } from "../components/ProgressRing";

/** The milestones the streak card looks forward to, in days. */
const MILESTONES = [50, 100, 365] as const;

const milestoneMeta: Record<
  (typeof MILESTONES)[number],
  { label: string; phrase: string; icon: typeof Trophy; iconClassName: string }
> = {
  50: {
    label: "50 Days Half-Century",
    phrase: "half-century",
    icon: Trophy,
    iconClassName: "text-amber-400",
  },
  100: {
    label: "100 Days Century Club",
    phrase: "century club",
    icon: Crown,
    iconClassName: "text-orange-400",
  },
  365: {
    label: "365 Days Year of Dedication",
    phrase: "year of dedication",
    icon: CalendarDots,
    iconClassName: "text-(--muted)",
  },
};

/**
 * The circle milestones still to reach: the next three while any are
 * ahead, or the last three once the whole year is done.
 */
function shownMilestones(currentStreak: number) {
  const ahead = MILESTONES.filter((days) => days > currentStreak);
  return ahead.length ? ahead.slice(0, 3) : MILESTONES.slice(-3);
}

/**
 * The current run as a ring, the next milestone as encouragement, and the
 * milestones still ahead.
 */
export function StreakDetails({
  currentStreak,
  longestStreak,
  detailHref,
}: {
  currentStreak: number;
  longestStreak: number;
  detailHref?: string;
}) {
  const next = MILESTONES.find((days) => days > currentStreak) ?? null;
  const daysToNextMilestone = next ? next - currentStreak : 0;
  const nextMeta =
    next !== null && next in milestoneMeta
      ? milestoneMeta[next as keyof typeof milestoneMeta]
      : null;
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
          } to reach your ${next}-day ${nextMeta?.phrase ?? "milestone"}!`
        : "You've completed a full year of learning. Keep going!";

  return (
    <ElevatedCard
      aria-labelledby="progress-streak-details-title"
      className="flex flex-col p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-orange-500/12 text-orange-400">
          <Fire size={18} weight="fill" aria-hidden="true" />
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

      <div className="mt-5 grid flex-1 items-center gap-5 md:grid-cols-[auto_minmax(0,1fr)_minmax(0,1.12fr)]">
        <ProgressRing
          share={ringShare}
          stroke={3}
          arcClassName="stroke-emerald-500"
          className="size-29 justify-self-center md:justify-self-start"
        >
          <span
            role="img"
            aria-label={`${currentStreak} day current streak`}
            className="text-center"
          >
            <span className="block text-2xl leading-none font-bold text-(--text) tabular-nums">
              {currentStreak}
            </span>
            <span className="mt-1 block text-[0.66rem] font-semibold text-(--text-secondary)">
              Days
            </span>
            <span className="mt-0.5 block text-[0.58rem] text-(--muted)">
              Current Streak
            </span>
          </span>
        </ProgressRing>

        <div className="min-w-0 text-center md:text-left">
          <p className="flex items-start justify-center gap-1.5 text-[0.82rem] leading-5 font-semibold text-(--text-secondary) md:justify-start">
            <Rocket
              size={17}
              weight="fill"
              aria-hidden="true"
              className="mt-1 shrink-0 text-orange-400"
            />
            <span>{encouragement}</span>
          </p>
          {detailHref ? (
            <a
              href={detailHref}
              className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-(--accent) px-3.5 py-2 text-xs font-semibold text-(--on-accent) transition-colors hover:bg-(--accent-hover) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)"
            >
              View Details
              <ArrowRight size={12} weight="bold" aria-hidden="true" />
            </a>
          ) : null}
        </div>

        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {longestStreak > 0 ? (
            <li className="flex items-start gap-2.5">
              <Star
                size={16}
                weight="fill"
                aria-hidden="true"
                className="mt-0.5 shrink-0 text-amber-400"
              />
              <p className="text-[0.8rem] leading-5 text-(--text-secondary)">
                Longest Streak{" "}
                <strong className="font-semibold whitespace-nowrap text-emerald-500">
                  {longestStreak} days
                </strong>
              </p>
            </li>
          ) : null}
          {shownMilestones(currentStreak).map((days) => {
            const milestone = milestoneMeta[days];
            const unlocked = currentStreak >= days;
            const Icon = milestone.icon;
            return (
              <li key={days} className="flex items-start gap-2.5">
                <Icon
                  size={16}
                  weight="fill"
                  aria-hidden="true"
                  className={`mt-0.5 shrink-0 ${milestone.iconClassName}`}
                />
                <div className="min-w-0">
                  <p className="text-[0.73rem] leading-4 font-semibold text-(--text-secondary)">
                    {milestone.label}
                  </p>
                  <p
                    className={`text-[0.66rem] ${
                      unlocked
                        ? "font-semibold text-emerald-500"
                        : "text-(--muted)"
                    }`}
                  >
                    {unlocked ? "(Unlocked)" : "(Coming Soon)"}
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </ElevatedCard>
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
      <div className="mt-5 grid flex-1 items-center gap-5 md:grid-cols-[auto_minmax(0,1fr)_minmax(0,1.12fr)]">
        <span
          className={`size-29 justify-self-center md:justify-self-start ${roundBone}`}
        />
        <span className={`h-12 ${bone}`} />
        <span className={`h-28 ${bone}`} />
      </div>
    </ElevatedCard>
  );
}
