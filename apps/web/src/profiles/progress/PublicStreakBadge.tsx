import { StreakFlame } from "./StreakFlame";

/**
 * The current run, shown under the avatar and above the name on a public
 * profile, so the showcase below starts from the same figure.
 */
export function PublicStreakBadge({
  currentStreak,
}: {
  currentStreak: number;
}) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/25 bg-amber-400/10 py-1 pr-3 pl-1.5 text-xs font-semibold text-amber-700 shadow-[0_0_18px_rgb(251_191_36/0.12)] dark:text-amber-300">
      <StreakFlame className="size-4 shrink-0" />
      {currentStreak} day{currentStreak === 1 ? "" : "s"} streak
    </span>
  );
}
