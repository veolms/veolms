import { ListFilters } from "../components/ListFilters";
import type { CouponSortOption, CouponTabFilter } from "./couponHelpers";

type DiscountTypeFilter = "all" | "percentage" | "fixed";

export interface CouponFiltersBarProps {
  status: CouponTabFilter;
  onStatusChange: (status: CouponTabFilter) => void;
  counts: Record<CouponTabFilter, number>;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  sortBy: CouponSortOption;
  onSortChange: (sort: CouponSortOption) => void;
  discountTypeFilter: DiscountTypeFilter;
  onDiscountTypeFilterChange: (type: DiscountTypeFilter) => void;
  /** How many the list shows now; undefined while more are still to load. */
  shownCount?: number;
}

const statusLabels: readonly [CouponTabFilter, string][] = [
  ["all", "All statuses"],
  ["active", "Active"],
  ["scheduled", "Scheduled"],
  ["expired", "Expired"],
  ["draft", "Inactive"],
];

export function CouponFiltersBar({
  status,
  onStatusChange,
  counts,
  searchQuery,
  onSearchChange,
  sortBy,
  onSortChange,
  discountTypeFilter,
  onDiscountTypeFilterChange,
  shownCount,
}: CouponFiltersBarProps) {
  return (
    <ListFilters
      className="mt-4 px-3 pb-3 sm:px-7 sm:pb-5"
      search={{
        id: "coupons-search-input",
        value: searchQuery,
        onChange: onSearchChange,
        placeholder: "Search by code or description",
        label: "Search coupons",
      }}
      filters={[
        {
          id: "coupons-status-filter",
          name: "Status",
          value: status,
          initial: "all",
          options: statusLabels.map(
            ([id, label]) =>
              [id, label, { label: `${label} (${counts[id]})` }] as const,
          ),
          onChange: (value) => onStatusChange(value as CouponTabFilter),
        },
        {
          id: "coupons-type-filter",
          name: "Discount type",
          value: discountTypeFilter,
          initial: "all",
          options: [
            ["all", "All types"],
            ["percentage", "Percentage"],
            ["fixed", "Fixed amount"],
          ],
          onChange: (value) =>
            onDiscountTypeFilterChange(value as DiscountTypeFilter),
        },
      ]}
      sort={{
        id: "coupons-sort-filter",
        value: sortBy,
        options: [
          ["newest", "Newest"],
          ["oldest", "Oldest"],
          ["discount_high", "Highest discount"],
          ["expiring_soon", "Expiring soon"],
        ],
        onChange: (value) => onSortChange(value as CouponSortOption),
      }}
      count={
        shownCount === undefined
          ? undefined
          : `${shownCount} ${shownCount === 1 ? "coupon" : "coupons"}`
      }
    />
  );
}
