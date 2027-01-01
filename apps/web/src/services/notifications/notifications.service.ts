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
import { runAction } from "../waitingActions";
import type { NotificationListFilters } from "./notifications.keys";

/** The account that started a quiet-hours request, so a request answered
 *  after a tab switched accounts is refused by the API rather than applied
 *  to the wrong account (see notifications.routes.ts). */
function quietHoursAccountHeaders(
  accountId?: string | null,
): Record<string, string> {
  return accountId ? { [SETTINGS_ACCOUNT_HEADER]: accountId } : {};
}

const READ_MARKS = "read-marks";
export const QUIET_HOURS = "quiet-hours";

const readMark = (id: string, mark: "read" | "unread") =>
  ({
    lane: READ_MARKS,
    key: `read-mark:${id}`,
    method: "PATCH",
    path: `/notifications/${id}/${mark}`,
  }) as const;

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
    runAction<NotificationReadState>(readMark(id, "read")),

  markUnread: (id: string): Promise<NotificationReadState> =>
    runAction<NotificationReadState>(readMark(id, "unread")),

  markAllRead: (): Promise<{ updatedCount: number }> =>
    runAction<{ updatedCount: number }>({
      lane: READ_MARKS,
      method: "POST",
      path: "/notifications/read-all",
      tellsAge: true,
    }),

  archive: (id: string): Promise<{ archived: true }> =>
    runAction<{ archived: true }>({
      lane: READ_MARKS,
      method: "PATCH",
      path: `/notifications/${id}/archive`,
    }),

  getPreferences: (): Promise<NotificationPreferencesResponse> =>
    api.get<NotificationPreferencesResponse>("/notification-preferences"),

  updatePreferences: (
    input: UpdateNotificationPreferences,
  ): Promise<NotificationPreferencesResponse> =>
    // Each names only what it changes, so all of them go, in order.
    runAction<NotificationPreferencesResponse>({
      lane: "notification-preferences",
      method: "PUT",
      path: "/notification-preferences",
      body: input,
    }),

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
    runAction<NotificationQuietHoursState>({
      lane: QUIET_HOURS,
      key: QUIET_HOURS,
      method: "PUT",
      path: "/notification-quiet-hours",
      body: input,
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
    runAction<NotificationQuietHoursState>({
      lane: QUIET_HOURS,
      key: QUIET_HOURS,
      method: "DELETE",
      path: "/notification-quiet-hours",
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
