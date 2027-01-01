import type {
  OrdersListQueryInput,
  OrderStatsQueryInput,
  OrderView,
} from "@veolms/contracts";

export const orderKeys = {
  all: ["orders"] as const,
  lists: () => [...orderKeys.all, "list"] as const,
  list: (params?: OrdersListQueryInput) =>
    [...orderKeys.lists(), params] as const,
  stats: (params?: OrderStatsQueryInput) =>
    [...orderKeys.all, "stats", params] as const,
  courseOptions: () => [...orderKeys.all, "course-options"] as const,
  countryOptions: () => [...orderKeys.all, "country-options"] as const,
  exchangeRates: () => [...orderKeys.all, "exchange-rates"] as const,
  needsRefund: () => [...orderKeys.all, "needs-refund"] as const,
  detail: (id: string, view?: OrderView) =>
    [...orderKeys.all, "detail", id, view] as const,
  invoice: (id: string, view?: OrderView) =>
    [...orderKeys.all, "invoice", id, view] as const,
};
