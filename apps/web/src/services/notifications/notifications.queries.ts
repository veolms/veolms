import {
  keepPreviousData,
  queryOptions,
  type QueryClient,
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect, useSyncExternalStore } from "react";

import type { ApiError } from "../../lib/api-error";
import type { NotificationQuietHoursState } from "@veolms/contracts";
import { authStore, useAuthStore } from "../../store/auth.store";
import {
  notificationKeys,
  type NotificationListFilters,
} from "./notifications.keys";
import { notificationsService } from "./notifications.service";
import {
  isNotificationStreamLive,
  startNotificationStream,
  subscribeNotificationStreamLive,
} from "./notifications.stream";

export function useNotifications(filters: NotificationListFilters) {
  return useInfiniteQuery({
    queryKey: notificationKeys.list(filters),
    queryFn: ({ pageParam }) =>
      notificationsService.list({
        ...filters,
        ...(pageParam ? { cursor: pageParam } : {}),
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    // The old list stays while a changed filter's list loads.
    placeholderData: keepPreviousData,
    staleTime: 30_000,
    refetchOnWindowFocus: true,
  });
}

export function useNotificationSummary(options?: { enabled?: boolean }) {
  // While the live stream (notifications.stream.ts) is connected it says
  // when to refetch, and the poll is only a safety net.
  const streamLive = useSyncExternalStore(
    subscribeNotificationStreamLive,
    isNotificationStreamLive,
    () => false,
  );
  return useQuery({
    queryKey: notificationKeys.summary(),
    queryFn: notificationsService.summary,
    enabled: options?.enabled ?? true,
    // Every open tab of every signed-in learner asks, so the interval is
    // most of this route's load (8% of all API requests at 30 s). A tab
    // in the background does not poll at all, and coming back to one asks
    // at once (focus), so a new badge still shows when it is looked at.
    staleTime: 60_000,
    refetchInterval: streamLive ? 10 * 60_000 : 120_000,
    refetchOnWindowFocus: true,
  });
}

/**
 * Keeps this tab's notifications live (Server-Sent Events) while `enabled`,
 * i.e. while someone is signed in. Mounted once, in the app shell.
 */
export function useNotificationStream(enabled: boolean) {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!enabled) return;
    return startNotificationStream(queryClient);
  }, [enabled, queryClient]);
}

export function useNotificationPreferences(options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: notificationKeys.preferences(),
    queryFn: notificationsService.getPreferences,
    enabled: options?.enabled ?? true,
    staleTime: 60_000,
  });
}

const quietHoursWriteVersions = new Map<string, number>();

/**
 * Marks a quiet-hours change for one account (saved here, or heard of from
 * another device): an answer asked for before it is old.
 */
export function noteNotificationQuietHoursWrite(
  accountId: string | null,
): void {
  const key = accountId ?? "guest";
  quietHoursWriteVersions.set(key, (quietHoursWriteVersions.get(key) ?? 0) + 1);
}

function quietHoursWriteVersion(userId: string | null | undefined): number {
  return quietHoursWriteVersions.get(userId ?? "guest") ?? 0;
}

/**
 * One account's quiet hours, shared by Settings and the chat alerts, so a
 * save in Settings is known to the alerts at once.
 */
export function quietHoursQueryOptions(
  queryClient: QueryClient,
  userId: string | undefined,
) {
  const load = (): Promise<NotificationQuietHoursState> => {
    const generation = authStore.getWriteGeneration();
    const key = notificationKeys.quietHours(userId);
    // A retry or refetch must still belong to the account that started it:
    // never send this request with the stale account id after a switch.
    if ((authStore.getState().user?.id ?? null) !== (userId ?? null)) {
      const stale: ApiError = {
        status: 401,
        code: "AUTH_STALE",
        message: "The account changed.",
      };
      throw stale;
    }
    // Track successful writes by version, not by cache object identity:
    // TanStack Query keeps the same reference when a save response equals
    // the cached value, and a delayed older GET must still not overwrite it.
    const writeVersion = quietHoursWriteVersion(userId);
    return notificationsService.getQuietHours(userId).then((response) => {
      // A sign-in, sign-out or account switch while the request was in
      // flight makes its answer old: never publish another account's (or
      // a signed-out) state into this tab's cache. Asked again, which
      // stops above unless it is still this account (a sign-in window
      // saves the same person twice).
      if (generation !== authStore.getWriteGeneration()) return load();
      // A save already published a newer answer into this same key while
      // this read was out (the mutations write the server's answer on
      // success). The read's own snapshot is older than that write, so
      // keep the write: publishing the older answer would restore state
      // the server has already moved past.
      if (quietHoursWriteVersion(userId) !== writeVersion) {
        const cached =
          queryClient.getQueryData<NotificationQuietHoursState>(key);
        // Nothing kept yet: the change came from another device.
        return cached ?? load();
      }
      return response;
    });
  };
  return queryOptions({
    queryKey: notificationKeys.quietHours(userId),
    queryFn: load,
    staleTime: 30_000,
    // No focus refetch: a refetch that read an older answer could restore
    // it over a save already in the cache (the mutations publish the
    // server's answer into the same key).
    refetchOnWindowFocus: false,
  });
}

export function useNotificationQuietHours(options?: { enabled?: boolean }) {
  const userId = useAuthStore((state) => state.user?.id);
  const queryClient = useQueryClient();
  return useQuery({
    ...quietHoursQueryOptions(queryClient, userId),
    enabled: Boolean(userId) && (options?.enabled ?? true),
  });
}

export type NotificationQueryError = ApiError;
