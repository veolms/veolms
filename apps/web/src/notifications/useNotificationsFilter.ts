import { useMemo, useState } from "react";

import {
  DEFAULT_DEBOUNCE_DELAY_MS,
  useDebounceValue,
} from "../hooks/useDebounce";

import {
  useArchiveNotification,
  useMarkAllNotificationsRead,
  useMarkNotificationRead,
  useMarkNotificationUnread,
  useNotificationSummary,
  useNotifications,
} from "../services/notifications";
import {
  toNotificationItem,
  type NotificationDateGroup,
  type NotificationItem,
  type NotificationTabId,
} from "./notificationsData";

export interface UseNotificationsFilterReturn {
  groupedNotifications: Record<
    NotificationDateGroup,
    readonly NotificationItem[]
  >;
  totalFilteredCount: number;
  activeTab: NotificationTabId;
  setActiveTab: (tab: NotificationTabId) => void;
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  unreadOnly: boolean;
  setUnreadOnly: (unreadOnly: boolean) => void;
  /** Unread count per tab; Done has none. */
  tabCounts: Record<Exclude<NotificationTabId, "done">, number>;
  markAllAsRead: () => void;
  markAsRead: (id: string) => void;
  markAsUnread: (id: string) => void;
  archiveNotification: (id: string) => void;
  resetFilters: () => void;
  isLoading: boolean;
  isError: boolean;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  loadMore: () => void;
  refetch: () => void;
}

export function useNotificationsFilter(
  setNotice?: (message: string) => void,
): UseNotificationsFilterReturn {
  const [activeTab, setActiveTab] = useState<NotificationTabId>("for-you");
  const [searchQuery, setSearchQuery] = useState("");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [debouncedSearch, setDebouncedSearchImmediately] = useDebounceValue(
    searchQuery.trim(),
    DEFAULT_DEBOUNCE_DELAY_MS,
  );

  const feed = useNotifications({
    group: activeTab,
    ...(unreadOnly && activeTab !== "done" ? { unread: true } : {}),
    ...(debouncedSearch ? { search: debouncedSearch } : {}),
  });
  const summary = useNotificationSummary();
  const markReadMutation = useMarkNotificationRead();
  const markUnreadMutation = useMarkNotificationUnread();
  const markAllReadMutation = useMarkAllNotificationsRead();
  const archiveMutation = useArchiveNotification();

  const notifications = useMemo(
    () =>
      feed.data?.pages
        .flatMap((page) => page.items)
        .map((item) => toNotificationItem(item))
        // Done is finished business: no unread dots there.
        .map((item) =>
          activeTab === "done" ? { ...item, isRead: true } : item,
        ) ?? [],
    [feed.data, activeTab],
  );

  const groupedNotifications = useMemo(() => {
    const groups: Record<NotificationDateGroup, NotificationItem[]> = {
      today: [],
      week: [],
      earlier: [],
    };
    for (const item of notifications) groups[item.dateGroup].push(item);
    return groups;
  }, [notifications]);

  const resetFilters = () => {
    setSearchQuery("");
    setDebouncedSearchImmediately("");
    setUnreadOnly(false);
  };

  return {
    groupedNotifications,
    totalFilteredCount: notifications.length,
    activeTab,
    setActiveTab,
    searchQuery,
    setSearchQuery,
    unreadOnly,
    setUnreadOnly,
    tabCounts: {
      "for-you": summary.data?.forYouUnreadCount ?? 0,
      updates: summary.data?.updatesUnreadCount ?? 0,
    },
    // A failed action used to show nothing at all: the notification simply
    // stayed as it was, with no hint that the request had been refused.
    markAllAsRead: () =>
      markAllReadMutation.mutate(undefined, {
        onSuccess: () => setNotice?.("All notifications marked as read."),
        onError: () =>
          setNotice?.("Couldn't mark notifications as read. Please try again."),
      }),
    markAsRead: (id) =>
      markReadMutation.mutate(id, {
        onError: () =>
          setNotice?.("Couldn't mark this as read. Please try again."),
      }),
    markAsUnread: (id) =>
      markUnreadMutation.mutate(id, {
        onError: () =>
          setNotice?.("Couldn't mark this as unread. Please try again."),
      }),
    archiveNotification: (id) =>
      archiveMutation.mutate(id, {
        onSuccess: () => setNotice?.("Moved to Done."),
        onError: () =>
          setNotice?.("Couldn't move this to Done. Please try again."),
      }),
    resetFilters,
    isLoading: feed.isPending,
    isError: feed.isError,
    hasNextPage: Boolean(feed.hasNextPage),
    isFetchingNextPage: feed.isFetchingNextPage,
    loadMore: () => void feed.fetchNextPage(),
    refetch: () => void feed.refetch(),
  };
}
