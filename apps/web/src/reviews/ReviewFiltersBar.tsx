import { ListFilters } from "../components/ListFilters";
import type { RatingFilterOption, SortOption } from "./useReviewsFilter";

export interface ReviewFiltersBarProps {
  searchQuery: string;
  onSearchChange: (query: string) => void;
  ratingFilter: RatingFilterOption;
  onRatingFilterChange: (rating: RatingFilterOption) => void;
  sortBy: SortOption;
  onSortByChange: (sort: SortOption) => void;
  verifiedOnly: boolean;
  onVerifiedOnlyChange: (verifiedOnly: boolean) => void;
  totalCount: number;
}

export function ReviewFiltersBar({
  searchQuery,
  onSearchChange,
  ratingFilter,
  onRatingFilterChange,
  sortBy,
  onSortByChange,
  verifiedOnly,
  onVerifiedOnlyChange,
  totalCount,
}: ReviewFiltersBarProps) {
  return (
    <ListFilters
      search={{
        id: "reviews-search-input",
        value: searchQuery,
        onChange: onSearchChange,
        placeholder: "Search reviews...",
        label: "Search reviews",
      }}
      filters={[
        {
          id: "reviews-rating-filter",
          name: "Rating",
          value: ratingFilter,
          initial: "all",
          options: [
            ["all", "All ratings"],
            ["5", "5 stars"],
            ["4", "4 stars"],
            ["3", "3 stars"],
            ["2", "2 stars"],
            ["1", "1 star"],
          ],
          onChange: (value) =>
            onRatingFilterChange(value as RatingFilterOption),
        },
        {
          id: "reviews-learner-filter",
          name: "Learners",
          value: verifiedOnly ? "verified" : "all",
          initial: "all",
          options: [
            ["all", "All learners"],
            ["verified", "Verified learners"],
          ],
          onChange: (value) => onVerifiedOnlyChange(value === "verified"),
        },
      ]}
      sort={{
        id: "reviews-sort-filter",
        value: sortBy,
        options: [
          ["recent", "Most recent"],
          ["highest", "Highest rated"],
          ["lowest", "Lowest rated"],
          ["helpful", "Most helpful"],
        ],
        onChange: (value) => onSortByChange(value as SortOption),
      }}
      count={`${totalCount} ${totalCount === 1 ? "review" : "reviews"}`}
    />
  );
}
