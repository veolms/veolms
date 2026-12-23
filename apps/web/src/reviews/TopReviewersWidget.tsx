import { StarIcon as Star } from "@phosphor-icons/react/Star";
import type { TopReviewer } from "./reviewsData";
import { ElevatedCard } from "../components/ElevatedCard";

export interface TopReviewersWidgetProps {
  reviewers: readonly TopReviewer[];
  onSelectReviewer?: (reviewerName: string) => void;
  onViewAll?: () => void;
}

export function TopReviewersWidget({
  reviewers,
  onSelectReviewer,
  onViewAll,
}: TopReviewersWidgetProps) {
  return (
    <ElevatedCard
      aria-labelledby="top-reviewers-heading"
      className="p-5 md:p-6 transition-all"
    >
      <div className="flex items-center justify-between">
        <h3
          id="top-reviewers-heading"
          className="font-bold text-base text-(--text) tracking-tight"
        >
          Top reviewers
        </h3>
        {onViewAll && (
          <button
            type="button"
            onClick={onViewAll}
            className="text-xs font-semibold text-(--accent-ink) hover:underline cursor-pointer"
          >
            View all
          </button>
        )}
      </div>

      <div className="mt-4 flex flex-col gap-2.5">
        {reviewers.map((reviewer) => (
          <button
            type="button"
            key={reviewer.id}
            onClick={() => onSelectReviewer?.(reviewer.name)}
            className="flex w-full items-center justify-between gap-3 rounded-xl border-0 bg-transparent p-2 text-left transition-colors hover:bg-(--hover) cursor-pointer"
          >
            <span className="flex items-center gap-3 min-w-0">
              <img
                src={reviewer.avatarUrl}
                alt=""
                className="h-8 w-8 rounded-full object-cover border border-(--border) bg-(--surface-strong)"
                loading="lazy"
              />
              <span className="block min-w-0">
                <span className="block truncate font-bold text-xs md:text-sm text-(--text)">
                  {reviewer.name}
                </span>
                <span className="block text-xs text-(--muted)">
                  {reviewer.reviewCount} reviews
                </span>
              </span>
            </span>

            <span className="flex items-center gap-1 text-xs font-bold text-(--text) shrink-0">
              <Star size={13} weight="fill" className="text-(--accent-ink)" />
              <span>{reviewer.rating.toFixed(1)}</span>
            </span>
          </button>
        ))}
      </div>
    </ElevatedCard>
  );
}
