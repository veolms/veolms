import type { NotificationListQuery } from "@veolms/contracts";

export type NotificationListFilters = Omit<NotificationListQuery, "limit"> & {
  limit?: number;
};

export const notificationKeys = {
  all: ["notifications"] as const,
  lists: () => [...notificationKeys.all, "list"] as const,
  list: (filters: NotificationListFilters) =>
    [...notificationKeys.lists(), filters] as const,
  summary: () => [...notificationKeys.all, "summary"] as const,
  preferences: () => [...notificationKeys.all, "preferences"] as const,
  /**
   * The quiet-hours state belongs to one account, so the account id is part
   * of the key: a cached schedule can never be read by the next account
   * signed in on the same browser (same rule as settings and wishlist).
   */
  quietHours: (userId?: string | null) =>
    [...notificationKeys.all, "quiet-hours", userId ?? "guest"] as const,
};
