import type {
  NotificationListResponse,
  NotificationPreferencesResponse,
  NotificationQuietHoursOverride,
  NotificationQuietHoursState,
  NotificationReadState,
  NotificationSummary,
  UpdateNotificationPreferences,
  UpsertNotificationQuietHours,
} from "@veolms/contracts";
import { SETTINGS_ACCOUNT_HEADER } from "@veolms/contracts";

import { api, getApiRequestUrl } from "../../lib/api-client";
import type { NotificationListFilters } from "./notifications.keys";

/** The account that started a quiet-hours request, so a request answered
 *  after a tab switched accounts is refused by the API rather than applied
 *  to the wrong account (see notifications.routes.ts). */
function quietHoursAccountHeaders(
  accountId?: string | null,
): Record<string, string> {
  return accountId ? { [SETTINGS_ACCOUNT_HEADER]: accountId } : {};
}

export const notificationsService = {
  list: (
    filters: NotificationListFilters & { cursor?: string },
  ): Promise<NotificationListResponse> =>
    api.get<NotificationListResponse>("/notifications", {
      params: { limit: 25, ...filters },
    }),

  /**
   * Server-Sent Events: `ready` once open, `changed` when this user's
   * notifications change. Carries no notifications; refetch on each.
   */
  openChangeStream: (): EventSource =>
    new window.EventSource(getApiRequestUrl("/notifications/stream"), {
      withCredentials: true,
    }),

  summary: (): Promise<NotificationSummary> =>
    api.get<NotificationSummary>("/notifications/summary"),

  markRead: (id: string): Promise<NotificationReadState> =>
    api.patch<NotificationReadState>(`/notifications/${id}/read`),

  markUnread: (id: string): Promise<NotificationReadState> =>
    api.patch<NotificationReadState>(`/notifications/${id}/unread`),

  markAllRead: (): Promise<{ updatedCount: number }> =>
    api.post<{ updatedCount: number }>("/notifications/read-all"),

  archive: (id: string): Promise<{ archived: true }> =>
    api.patch<{ archived: true }>(`/notifications/${id}/archive`),

  getPreferences: (): Promise<NotificationPreferencesResponse> =>
    api.get<NotificationPreferencesResponse>("/notification-preferences"),

  updatePreferences: (
    input: UpdateNotificationPreferences,
  ): Promise<NotificationPreferencesResponse> =>
    api.put<NotificationPreferencesResponse>(
      "/notification-preferences",
      input,
    ),

  getQuietHours: (
    accountId?: string | null,
  ): Promise<NotificationQuietHoursState> =>
    api.get<NotificationQuietHoursState>("/notification-quiet-hours", {
      headers: quietHoursAccountHeaders(accountId),
    }),

  upsertQuietHours: (
    input: UpsertNotificationQuietHours,
    accountId?: string | null,
  ): Promise<NotificationQuietHoursState> =>
    api.put<NotificationQuietHoursState>("/notification-quiet-hours", input, {
      headers: quietHoursAccountHeaders(accountId),
    }),

  setQuietHoursOverride: (
    input: NotificationQuietHoursOverride,
    accountId?: string | null,
  ): Promise<NotificationQuietHoursState> =>
    api.post<NotificationQuietHoursState>(
      "/notification-quiet-hours/override",
      input,
      { headers: quietHoursAccountHeaders(accountId) },
    ),

  disableQuietHours: (
    accountId?: string | null,
  ): Promise<NotificationQuietHoursState> =>
    api.delete<NotificationQuietHoursState>("/notification-quiet-hours", {
      headers: quietHoursAccountHeaders(accountId),
    }),

  removeQuietHoursOverride: (
    accountId?: string | null,
  ): Promise<NotificationQuietHoursState> =>
    api.delete<NotificationQuietHoursState>(
      "/notification-quiet-hours/override",
      { headers: quietHoursAccountHeaders(accountId) },
    ),
};
