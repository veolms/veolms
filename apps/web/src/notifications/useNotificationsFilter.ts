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
} from "./notificationsData";
import { askFirst } from "../shell/askFirst";

export interface UseNotificationsFilterReturn {
  groupedNotifications: Record<
    NotificationDateGroup,
    readonly NotificationItem[]
  >;
  totalFilteredCount: number;
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  unreadOnly: boolean;
  /** A course slug, or "" for every course. */
  course: string;
  setCourse: (course: string) => void;
  setUnreadOnly: (unreadOnly: boolean) => void;
  unreadCount: number;
  markAllAsRead: () => void;
  markAsRead: (id: string) => void;
  markAsUnread: (id: string) => void;
  /** Hides it for good (the server archives it; nothing lists archived ones). */
  deleteNotification: (id: string) => void;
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
  const [searchQuery, setSearchQuery] = useState("");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [course, setCourse] = useState("");
  const [debouncedSearch, setDebouncedSearchImmediately] = useDebounceValue(
    searchQuery.trim(),
    DEFAULT_DEBOUNCE_DELAY_MS,
  );

  const feed = useNotifications({
    ...(unreadOnly ? { unread: true } : {}),
    ...(course ? { course } : {}),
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
        .map((item) => toNotificationItem(item)) ?? [],
    [feed.data],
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
    setCourse("");
  };

  return {
    groupedNotifications,
    totalFilteredCount: notifications.length,
    searchQuery,
    setSearchQuery,
    unreadOnly,
    setUnreadOnly,
    course,
    setCourse,
    unreadCount: summary.data?.unreadCount ?? 0,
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
    deleteNotification: (id) =>
      askFirst(
        {
          title: "Delete this notification?",
          description: "It cannot be brought back.",
          confirmLabel: "Delete",
        },
        () =>
          archiveMutation.mutate(id, {
            onError: () =>
              setNotice?.(
                "Couldn't delete this notification. Please try again.",
              ),
          }),
      ),
    markAsUnread: (id) =>
      markUnreadMutation.mutate(id, {
        onError: () =>
          setNotice?.("Couldn't mark this as unread. Please try again."),
      }),
    resetFilters,
    // With no old list to keep, a new filter's first load is loading too:
    // not "You're all caught up".
    isLoading:
      feed.isPending || (feed.isPlaceholderData && notifications.length === 0),
    isError: feed.isError,
    // The old list's next page is not the new filter's.
    hasNextPage: Boolean(feed.hasNextPage) && !feed.isPlaceholderData,
    isFetchingNextPage: feed.isFetchingNextPage,
    loadMore: () => void feed.fetchNextPage(),
    refetch: () => void feed.refetch(),
  };
}
