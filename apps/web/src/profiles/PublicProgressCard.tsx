import type { PublicLearningGraphResponse } from "@veolms/contracts";

import { LearningActivityGraph } from "./progress/LearningActivityGraph";
import { PublicProgressStats } from "./progress/PublicProgressStats";
import {
  publicProgressGraphStart,
  publicProgressShowcase,
} from "./progress/publicProgressData";

/**
 * The public learning showcase: this week, the last twelve months and the
 * streaks that come out of them.
 *
 * The figures come from the member's public answer, so the streak badge
 * above the name and the figures here agree. The self-tracking detail
 * (streak milestones and weekly insights) lives on the Progress page.
 */
export default function PublicProgressCard({
  graph,
}: {
  graph: PublicLearningGraphResponse;
}) {
  const data = publicProgressShowcase(graph);

  return (
    <section
      aria-labelledby="public-progress-title"
      className="flex min-w-0 flex-col gap-3"
    >
      <header className="flex flex-wrap items-end justify-between gap-x-5 gap-y-2">
        <h2
          id="public-progress-title"
          className="text-xl font-bold tracking-tight text-(--text)"
        >
          Learning Streaks
        </h2>
        <p className="mt-1 text-sm text-(--muted)">
          The last 12 months of learning, one day at a time.
        </p>
      </header>

      <PublicProgressStats data={data} />

      <LearningActivityGraph
        dayByDate={data.dayByDate}
        today={data.today}
        graphStart={publicProgressGraphStart(data.today)}
        goalMinutes={data.goalMinutes}
        qualifiedDays={data.qualifiedDays}
      />
    </section>
  );
}
