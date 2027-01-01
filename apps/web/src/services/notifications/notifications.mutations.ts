import type {
  Notification,
  NotificationListResponse,
  NotificationPreferencesResponse,
  NotificationSummary,
  NotificationQuietHoursOverride,
  NotificationQuietHoursState,
  UpdateNotificationPreferences,
  UpsertNotificationQuietHours,
} from "@veolms/contracts";
import {
  useMutation,
  useQueryClient,
  type InfiniteData,
  type QueryClient,
} from "@tanstack/react-query";
import type { ApiError } from "../../lib/api-error";
import { authStore, useAuthStore } from "../../store/auth.store";

import { notificationKeys } from "./notifications.keys";
import { noteNotificationQuietHoursWrite } from "./notifications.queries";
import { notificationsService } from "./notifications.service";

type Lists = InfiniteData<NotificationListResponse>;

/**
 * Shows a change at once, also while it waits for internet. A refused one is
 * put right by asking the server again.
 */
function showInLists(
  queryClient: QueryClient,
  change: (item: Notification) => Notification | null,
) {
  let unread = 0;
  const counted = new Set<string>();
  queryClient.setQueriesData<Lists>(
    { queryKey: notificationKeys.lists() },
    (lists) =>
      lists && {
        ...lists,
        pages: lists.pages.map((page) => ({
          ...page,
          items: page.items.flatMap((item) => {
            const next = change(item);
            if (!counted.has(item.id)) {
              counted.add(item.id);
              const isUnread = next !== null && next.readAt === null;
              unread += Number(isUnread) - Number(item.readAt === null);
            }
            return next ? [next] : [];
          }),
        })),
      },
  );
  queryClient.setQueryData<NotificationSummary>(
    notificationKeys.summary(),
    (summary) =>
      summary && {
        ...summary,
        unreadCount: Math.max(0, summary.unreadCount + unread),
      },
  );
}

function useNotificationChange<TVariables, TData>(
  mutationFn: (variables: TVariables) => Promise<TData>,
  change: (item: Notification, variables: TVariables) => Notification | null,
) {
  const queryClient = useQueryClient();
  const refresh = useRefreshNotifications();
  return useMutation({
    mutationFn,
    networkMode: "always",
    onMutate: async (variables) => {
      // A list still on its way would show the old state again.
      await queryClient.cancelQueries({ queryKey: notificationKeys.lists() });
      showInLists(queryClient, (item) => change(item, variables));
    },
    onSuccess: refresh,
    onError: () => void refresh(),
  });
}

const now = () => new Date().toISOString();

function useRefreshNotifications() {
  const queryClient = useQueryClient();
  return async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: notificationKeys.lists() }),
      queryClient.invalidateQueries({ queryKey: notificationKeys.summary() }),
    ]);
  };
}

/** Refuses a quiet-hours request whose initiating account is no longer the
 *  active one (for example a paused/retried mutation after an account switch). */
function assertActiveAccount(accountId: string | null): void {
  if (!accountId || (authStore.getState().user?.id ?? null) !== accountId) {
    const stale: ApiError = {
      status: 401,
      code: "AUTH_STALE",
      message: "The account changed.",
    };
    throw stale;
  }
}

function publishQuietHours(
  queryClient: ReturnType<typeof useQueryClient>,
  accountId: string | null,
  data: NotificationQuietHoursState,
): void {
  if (!accountId || (authStore.getState().user?.id ?? null) !== accountId) {
    return;
  }
  noteNotificationQuietHoursWrite(accountId);
  queryClient.setQueryData(notificationKeys.quietHours(accountId), data);
}

export const useMarkNotificationRead = () =>
  useNotificationChange(notificationsService.markRead, (item, id) =>
    item.id === id ? { ...item, readAt: item.readAt ?? now() } : item,
  );

export const useMarkNotificationUnread = () =>
  useNotificationChange(notificationsService.markUnread, (item, id) =>
    item.id === id ? { ...item, readAt: null } : item,
  );

export const useMarkAllNotificationsRead = () =>
  useNotificationChange<void, { updatedCount: number }>(
    notificationsService.markAllRead,
    (item) => ({ ...item, readAt: item.readAt ?? now() }),
  );

export const useArchiveNotification = () =>
  useNotificationChange(notificationsService.archive, (item, id) =>
    item.id === id ? null : item,
  );

const preferenceChanges = ["notification-preferences"];

export function useUpdateNotificationPreferences() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateNotificationPreferences) =>
      notificationsService.updatePreferences(input),
    networkMode: "always",
    onMutate: async ({ preferences }) => {
      const queryKey = notificationKeys.preferences();
      await queryClient.cancelQueries({ queryKey });
      const changed = new Map(
        preferences.map((item) => [
          `${item.notificationType}:${item.channel}`,
          item,
        ]),
      );
      queryClient.setQueryData<NotificationPreferencesResponse>(
        queryKey,
        (shown) => {
          if (!shown) return shown;
          const kept = shown.preferences.filter(
            (item) => !changed.has(`${item.notificationType}:${item.channel}`),
          );
          return { ...shown, preferences: [...kept, ...changed.values()] };
        },
      );
    },
    onSuccess: (data) => {
      // An answer to an earlier change must not undo a later one on screen.
      if (queryClient.isMutating({ mutationKey: preferenceChanges }) > 1)
        return;
      queryClient.setQueryData(notificationKeys.preferences(), data);
    },
    onError: () =>
      void queryClient.invalidateQueries({
        queryKey: notificationKeys.preferences(),
      }),
    mutationKey: preferenceChanges,
  });
}

interface UpsertQuietHoursVariables {
  accountId: string | null;
  input: UpsertNotificationQuietHours;
}

export function useUpsertNotificationQuietHours() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ accountId, input }: UpsertQuietHoursVariables) => {
      assertActiveAccount(accountId);
      return notificationsService.upsertQuietHours(input, accountId);
    },
    networkMode: "always",
    onSuccess: (data, variables) => {
      publishQuietHours(queryClient, variables.accountId, data);
    },
  });
}

interface SetOverrideVariables {
  accountId: string | null;
  input: NotificationQuietHoursOverride;
}

export function useSetNotificationQuietHoursOverride() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ accountId, input }: SetOverrideVariables) => {
      assertActiveAccount(accountId);
      return notificationsService.setQuietHoursOverride(input, accountId);
    },
    onSuccess: (data, variables) => {
      publishQuietHours(queryClient, variables.accountId, data);
    },
  });
}

interface QuietHoursAccountVariables {
  accountId: string | null;
}

export function useRemoveNotificationQuietHoursOverride() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ accountId }: QuietHoursAccountVariables) => {
      assertActiveAccount(accountId);
      return notificationsService.removeQuietHoursOverride(accountId);
    },
    onSuccess: (data, variables) => {
      publishQuietHours(queryClient, variables.accountId, data);
    },
  });
}

export function useDisableNotificationQuietHours() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ accountId }: QuietHoursAccountVariables) => {
      assertActiveAccount(accountId);
      return notificationsService.disableQuietHours(accountId);
    },
    networkMode: "always",
    onSuccess: (data, variables) => {
      publishQuietHours(queryClient, variables.accountId, data);
    },
  });
}
