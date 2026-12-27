import { useCallback, useMemo, useState } from "react";
import type { LearnerOrder, OrderSortOrder } from "@veolms/contracts";
import { formatMoney } from "@veolms/contracts/commerce/money";
import {
  DEFAULT_DEBOUNCE_DELAY_MS,
  useDebounceValue,
} from "../hooks/useDebounce";
import type { OrderHistoryItem } from "./orderHistoryData";
import { buildOrderHistoryListFilter } from "./orderHistoryQuery";
import { useMyOrders } from "../services/orders";
import { adaptOrderToOrderHistoryItem } from "../orders/orderAdapter";

export interface UseOrderHistoryFilterReturn {
  orders: readonly OrderHistoryItem[];
  paginatedOrders: readonly OrderHistoryItem[];
  totalFilteredCount: number;
  totalLoadedCount: number;
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  dateRangeFilter: string;
  setDateRangeFilter: (range: string) => void;
  statusFilter: string;
  setStatusFilter: (status: string) => void;
  paymentMethodFilter: string;
  setPaymentMethodFilter: (method: string) => void;
  currentPage: number;
  setCurrentPage: (page: number) => void;
  pageSize: number;
  totalPages: number;
  sortOrder: OrderSortOrder;
  toggleSortOrder: () => void;
  resetFilters: () => void;
  isLoading: boolean;
  /** Nothing could be loaded; a failed refresh or next page keeps the list. */
  isError: boolean;
  isFetchNextPageError: boolean;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  fetchNextPage: () => void;
  refetch: () => void;
}

/** A partial refund leaves the purchase with the buyer: not "Refunded". */
function toHistoryItem(order: LearnerOrder): OrderHistoryItem {
  const item = adaptOrderToOrderHistoryItem(order);
  if (order.status !== "partially_refunded") return item;
  return {
    ...item,
    statusLabel: "Partly refunded",
    ...(order.refundedAmount
      ? {
          returnedNote: `${formatMoney(order.refundedAmount, { currency: order.currency || "INR" })} returned`,
        }
      : {}),
  };
}

function getDateBounds(range: string): { from?: Date; to?: Date } {
  const now = new Date();
  if (range === "all") return {};

  // Any four-digit year the filter bar offers, not a fixed pair of years.
  if (/^\d{4}$/.test(range)) {
    return {
      from: new Date(Number(range), 0, 1),
      to: new Date(Number(range), 11, 31, 23, 59, 59, 999),
    };
  }

  const from = new Date(now);
  if (range === "30d") from.setDate(from.getDate() - 30);
  else if (range === "3m") from.setMonth(from.getMonth() - 3);
  else if (range === "6m") from.setMonth(from.getMonth() - 6);
  else return {};

  return { from, to: now };
}

export function useOrderHistoryFilter(
  _setNotice?: (message: string) => void,
): UseOrderHistoryFilterReturn {
  const [searchQuery, setSearchQueryState] = useState("");
  const [debouncedSearch] = useDebounceValue(
    searchQuery.trim(),
    DEFAULT_DEBOUNCE_DELAY_MS,
  );
  const [dateRangeFilter, setDateRangeFilterState] = useState("all");
  const [statusFilter, setStatusFilterState] = useState("all");
  const [paymentMethodFilter, setPaymentMethodFilterState] = useState("all");
  const [currentPage, setCurrentPageState] = useState(1);
  const [sortOrder, setSortOrder] = useState<OrderSortOrder>("desc");
  const pageSize = 10;

  const dateBounds = useMemo(
    () => getDateBounds(dateRangeFilter),
    [dateRangeFilter],
  );
  // Status and search are answered by the server, over every purchase and
  // not only the pages loaded so far.
  const queryParams = useMemo(
    () => ({
      limit: 30,
      sortOrder,
      ...dateBounds,
      ...buildOrderHistoryListFilter(statusFilter, debouncedSearch),
    }),
    [dateBounds, debouncedSearch, sortOrder, statusFilter],
  );
  const {
    data,
    isLoading,
    isError,
    isFetchNextPageError,
    hasNextPage = false,
    isFetchingNextPage,
    fetchNextPage,
    refetch,
  } = useMyOrders(queryParams);

  const ordersList = useMemo(
    () => (data?.pages.flatMap((page) => page.orders) ?? []).map(toHistoryItem),
    [data?.pages],
  );

  // The payment method is the one filter the server does not take: it is
  // applied here, to the purchases loaded so far.
  const filteredOrders = useMemo(
    () =>
      paymentMethodFilter === "all"
        ? ordersList
        : ordersList.filter(
            (order) => order.payment.type === paymentMethodFilter,
          ),
    [ordersList, paymentMethodFilter],
  );

  const totalPages = Math.max(1, Math.ceil(filteredOrders.length / pageSize));
  const safeCurrentPage = Math.min(currentPage, totalPages);
  const paginatedOrders = useMemo(() => {
    const start = (safeCurrentPage - 1) * pageSize;
    return filteredOrders.slice(start, start + pageSize);
  }, [filteredOrders, pageSize, safeCurrentPage]);

  const setSearchQuery = useCallback((query: string) => {
    setSearchQueryState(query);
    setCurrentPageState(1);
  }, []);
  const setDateRangeFilter = useCallback((range: string) => {
    setDateRangeFilterState(range);
    setCurrentPageState(1);
  }, []);
  const setStatusFilter = useCallback((status: string) => {
    setStatusFilterState(status);
    setCurrentPageState(1);
  }, []);
  const setPaymentMethodFilter = useCallback((method: string) => {
    setPaymentMethodFilterState(method);
    setCurrentPageState(1);
  }, []);
  const setCurrentPage = useCallback((page: number) => {
    setCurrentPageState(Math.max(1, page));
  }, []);
  const toggleSortOrder = useCallback(() => {
    setSortOrder((current) => (current === "desc" ? "asc" : "desc"));
    setCurrentPageState(1);
  }, []);
  const resetFilters = useCallback(() => {
    setSearchQueryState("");
    setDateRangeFilterState("all");
    setStatusFilterState("all");
    setPaymentMethodFilterState("all");
    setCurrentPageState(1);
    setSortOrder("desc");
  }, []);

  return {
    orders: filteredOrders,
    paginatedOrders,
    totalFilteredCount: filteredOrders.length,
    totalLoadedCount: ordersList.length,
    searchQuery,
    setSearchQuery,
    dateRangeFilter,
    setDateRangeFilter,
    statusFilter,
    setStatusFilter,
    paymentMethodFilter,
    setPaymentMethodFilter,
    currentPage: safeCurrentPage,
    setCurrentPage,
    pageSize,
    totalPages,
    sortOrder,
    toggleSortOrder,
    resetFilters,
    isLoading,
    isError: isError && !data,
    isFetchNextPageError,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
    refetch,
  };
}
