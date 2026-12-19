import type {
  NotificationQuietHoursOverride,
  NotificationQuietHoursState,
  UpdateNotificationPreferences,
  UpsertNotificationQuietHours,
} from "@veolms/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { ApiError } from "../../lib/api-error";
import { authStore, useAuthStore } from "../../store/auth.store";

import { notificationKeys } from "./notifications.keys";
import { noteNotificationQuietHoursWrite } from "./notifications.queries";
import { notificationsService } from "./notifications.service";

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

export function useMarkNotificationRead() {
  const refresh = useRefreshNotifications();
  return useMutation({
    mutationFn: notificationsService.markRead,
    onSuccess: refresh,
  });
}

export function useMarkNotificationUnread() {
  const refresh = useRefreshNotifications();
  return useMutation({
    mutationFn: notificationsService.markUnread,
    onSuccess: refresh,
  });
}

export function useMarkAllNotificationsRead() {
  const refresh = useRefreshNotifications();
  return useMutation({
    mutationFn: notificationsService.markAllRead,
    onSuccess: refresh,
  });
}

export function useArchiveNotification() {
  const refresh = useRefreshNotifications();
  return useMutation({
    mutationFn: notificationsService.archive,
    onSuccess: refresh,
  });
}

export function useUpdateNotificationPreferences() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateNotificationPreferences) =>
      notificationsService.updatePreferences(input),
    onSuccess: (data) => {
      queryClient.setQueryData(notificationKeys.preferences(), data);
    },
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
    onSuccess: (data, variables) => {
      publishQuietHours(queryClient, variables.accountId, data);
    },
  });
}
