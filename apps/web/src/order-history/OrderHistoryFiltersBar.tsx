import { ListFilters } from "../components/ListFilters";

export interface OrderHistoryFiltersBarProps {
  searchQuery: string;
  onSearchChange: (query: string) => void;
  dateRangeFilter: string;
  onDateRangeFilterChange: (range: string) => void;
  statusFilter: string;
  onStatusFilterChange: (status: string) => void;
  paymentMethodFilter: string;
  onPaymentMethodFilterChange: (method: string) => void;
  /** How many match; undefined while they load. */
  totalCount?: number;
}

// The year options follow the calendar: fixed years stopped at 2025 and left
// later purchases with no year to pick.
const currentYear = new Date().getFullYear();

const dateRangeOptions: readonly [string, string][] = [
  ["all", "All dates"],
  ["30d", "Last 30 days"],
  ["3m", "Last 3 months"],
  ["6m", "Last 6 months"],
  [String(currentYear), `Year ${currentYear}`],
  [String(currentYear - 1), `Year ${currentYear - 1}`],
];

// Only statuses and payment methods an order in this list can actually have:
// cancelled orders are shown as Failed, and the payment method is known only
// as UPI or not UPI.
const statusOptions: readonly [string, string][] = [
  ["all", "All statuses"],
  ["completed", "Completed"],
  ["processing", "Processing"],
  ["refunded", "Refunded"],
  ["failed", "Failed"],
];

const paymentMethodOptions: readonly [string, string][] = [
  ["all", "All payment methods"],
  ["upi", "UPI"],
  ["other", "Other"],
];

export function OrderHistoryFiltersBar({
  searchQuery,
  onSearchChange,
  dateRangeFilter,
  onDateRangeFilterChange,
  statusFilter,
  onStatusFilterChange,
  paymentMethodFilter,
  onPaymentMethodFilterChange,
  totalCount,
}: OrderHistoryFiltersBarProps) {
  return (
    <ListFilters
      search={{
        id: "order-history-search-input",
        value: searchQuery,
        onChange: onSearchChange,
        placeholder: "Search your orders, courses, or invoices...",
        label: "Search your orders, courses, or invoices",
      }}
      filters={[
        {
          id: "order-history-status-filter",
          name: "Status",
          value: statusFilter,
          initial: "all",
          options: statusOptions,
          onChange: onStatusFilterChange,
        },
        {
          id: "order-history-date-filter",
          name: "Date",
          value: dateRangeFilter,
          initial: "all",
          options: dateRangeOptions,
          onChange: onDateRangeFilterChange,
        },
        {
          id: "order-history-payment-filter",
          name: "Payment method",
          value: paymentMethodFilter,
          initial: "all",
          options: paymentMethodOptions,
          onChange: onPaymentMethodFilterChange,
        },
      ]}
      count={
        totalCount === undefined
          ? undefined
          : `${totalCount} ${totalCount === 1 ? "purchase" : "purchases"}`
      }
    />
  );
}
