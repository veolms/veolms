import type { SupportAdminStatsResponse } from "@veolms/contracts/support";
import { useState } from "react";

import {
  FEEDBACK_CATEGORY_ORDER,
  FEEDBACK_STATUS_ORDER,
  SUPPORT_CATEGORIES,
  SUPPORT_RATINGS,
  SUPPORT_STATUSES,
} from "../supportCatalog";
import { StatusIcon } from "./supportQueueCatalog";

/**
 * Average rating, how the ratings spread, what it is about and what is left
 * to read. A narrow list (a phone) shows the ratings first, the rest when asked for.
 */
export function FeedbackSummary({
  stats,
}: {
  stats: SupportAdminStatsResponse["feedback"] | undefined;
}) {
  const [showAll, setShowAll] = useState(false);
  const average = stats?.averageRating ?? null;
  const rated = stats?.ratings.reduce((sum, count) => sum + count, 0) ?? 0;
  const contactable = stats?.contactable ?? 0;
  // What a narrow list leaves out until it is asked for.
  const moreClasses = `group-data-narrow/support:col-span-full group-data-narrow/support:border-t group-data-narrow/support:border-[color-mix(in_srgb,var(--text)_9%,transparent)] group-data-narrow/support:pt-3 ${showAll ? "" : "group-data-narrow/support:hidden"}`;

  return (
    <section
      aria-label="Feedback in numbers"
      className="grid grid-cols-[auto_minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,0.9fr)] items-center gap-x-8.5 gap-y-3 rounded-2xl bg-(--card-surface) px-5.5 py-4 text-[0.78rem]/5.25 text-(--muted) group-data-narrow/support:grid-cols-[auto_minmax(0,1fr)] group-data-narrow/support:gap-x-5 group-data-narrow/support:gap-y-3.5 group-data-narrow/support:px-4 group-data-narrow/support:py-3.5"
    >
      <p className="m-0">
        <strong className="block text-[2.5rem]/11 font-bold tracking-[-0.04em] text-(--text) tabular-nums">
          {average === null ? "–" : average.toFixed(1)}
        </strong>
        of 5
        <br />
        {rated} {rated === 1 ? "rating" : "ratings"}
      </p>
      <Bars
        items={[...SUPPORT_RATINGS].reverse().map((rating) => ({
          label: rating.label,
          count: stats?.ratings[rating.value - 1] ?? 0,
          color: rating.color,
        }))}
      />
      <Bars
        className={moreClasses}
        items={FEEDBACK_CATEGORY_ORDER.map((value) => ({
          label: SUPPORT_CATEGORIES[value].short,
          count: stats?.[value as "idea"] ?? 0,
        }))}
      />
      <div className={moreClasses}>
        {FEEDBACK_STATUS_ORDER.map((value) => (
          <p key={value} className="m-0 flex items-center gap-2">
            <StatusIcon status={value} size={16} />
            <span className="min-w-0 flex-1 truncate">
              {SUPPORT_STATUSES[value].staffLabel}
            </span>
            <b className="font-semibold text-(--text) tabular-nums">
              {stats?.[value as "new"] ?? 0}
            </b>
          </p>
        ))}
        <p className="m-0">
          {contactable} {contactable === 1 ? "learner" : "learners"} said we may
          write back
        </p>
      </div>
      <button
        type="button"
        aria-expanded={showAll}
        onClick={() => setShowAll(!showAll)}
        className="relative col-span-full hidden justify-self-start text-[0.8125rem]! font-semibold! text-(--text-secondary) after:absolute after:-inset-x-2 after:-inset-y-3 hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-(--accent) group-data-narrow/support:block"
      >
        {showAll ? "Show less" : "Show types and statuses"}
      </button>
    </section>
  );
}

function Bars({
  items,
  className = "",
}: {
  items: readonly { label: string; count: number; color?: string }[];
  className?: string;
}) {
  const most = Math.max(1, ...items.map((item) => item.count));
  return (
    <div
      className={`grid grid-cols-[auto_minmax(1.5rem,1fr)_auto] items-center gap-x-3 ${className}`}
    >
      {items.map((item) => (
        <p key={item.label} className="contents">
          <span>{item.label}</span>
          <span
            aria-hidden="true"
            className="h-1.25 overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--text)_8%,transparent)]"
          >
            <span
              className="block h-full rounded-full"
              style={{
                width: `${(item.count / most) * 100}%`,
                backgroundColor: item.color ?? "var(--muted)",
              }}
            />
          </span>
          <b className="text-right font-semibold text-(--text) tabular-nums">
            {item.count}
          </b>
        </p>
      ))}
    </div>
  );
}
