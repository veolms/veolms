import { useMemo } from "react";

import { LearningActivityGraph } from "./progress/LearningActivityGraph";
import { PublicProgressStats } from "./progress/PublicProgressStats";
import type { PublicProgressShowcase } from "./progress/publicProgressDemo";
import { publicProgressGraphStart } from "./progress/publicProgressData";

/**
 * The public learning showcase: this week, the last twelve months and the
 * streaks that come out of them.
 *
 * The figures are the demo's until the public history is connected, so the
 * layout can be reviewed on its own. The `PublicProgressShowcase` shape is
 * the one the history will fill; the page fills it once, so the streak badge
 * above the name and the figures here agree. The self-tracking detail
 * (streak milestones and weekly insights) lives on the Progress page.
 */
export default function PublicProgressCard({
  data,
}: {
  data: PublicProgressShowcase;
}) {
  const graphStart = useMemo(
    () => publicProgressGraphStart(data.today),
    [data.today],
  );

  return (
    <section
      aria-labelledby="public-progress-title"
      className="flex min-w-0 flex-col gap-3"
    >
      <header className="flex flex-wrap items-end justify-between gap-x-5 gap-y-2">
        <div>
          <h2
            id="public-progress-title"
            className="text-xl font-bold tracking-tight text-(--text)"
          >
            Learning Streaks
          </h2>
          <p className="mt-1 text-sm text-(--muted)">
            The last 12 months of learning, one day at a time.
          </p>
        </div>
        <span className="inline-flex items-center gap-2 text-xs text-(--muted)">
          <span
            aria-hidden="true"
            className="size-1.5 rounded-full bg-emerald-500 shadow-[0_0_0_4px_color-mix(in_srgb,var(--color-emerald-500)_16%,transparent)]"
          />
          Synced just now
        </span>
      </header>

      <PublicProgressStats data={data} />

      <LearningActivityGraph
        dayByDate={data.dayByDate}
        today={data.today}
        graphStart={graphStart}
        goalMinutes={data.goalMinutes}
        qualifiedDays={data.qualifiedDays}
      />
    </section>
  );
}
