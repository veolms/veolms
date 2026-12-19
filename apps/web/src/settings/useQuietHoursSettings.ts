import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type {
  NotificationQuietHoursOverride as ApiNotificationQuietHoursOverride,
  NotificationQuietHoursState,
  UpsertNotificationQuietHours,
} from "@veolms/contracts";

import { getApiError, type ApiError } from "../lib/api-error";
import { getDeviceTimeZone } from "../lib/device-time-zone";
import { authStore, useAuthStore } from "../store/auth.store";
import {
  notificationKeys,
  useDisableNotificationQuietHours,
  useNotificationQuietHours,
  useRemoveNotificationQuietHoursOverride,
  useSetNotificationQuietHoursOverride,
  useUpsertNotificationQuietHours,
} from "../services/notifications";
import type {
  QuietHoursOverride,
  QuietHoursSaveStatus,
  QuietHoursSchedule,
} from "./DailyQuietHoursCard";

const DEFAULT_SCHEDULE: QuietHoursSchedule = {
  start: 22 * 60,
  end: 7 * 60,
  enabled: false,
};
const SAVE_DEBOUNCE_MS = 600;

function parseApiTime(value: string): number {
  const [hours, minutes] = value.split(":").map(Number);
  return (hours ?? 0) * 60 + (minutes ?? 0);
}

function formatApiTime(minutes: number): string {
  const normalized = ((Math.round(minutes) % 1440) + 1440) % 1440;
  const hours = Math.floor(normalized / 60);
  return `${String(hours).padStart(2, "0")}:${String(normalized % 60).padStart(2, "0")}`;
}

function scheduleFromState(
  state: NotificationQuietHoursState | undefined,
): QuietHoursSchedule | null {
  if (!state) return null;
  if (!state.schedule) return { ...DEFAULT_SCHEDULE };
  return {
    start: parseApiTime(state.schedule.startTime),
    end: parseApiTime(state.schedule.endTime),
    enabled: state.schedule.enabled,
  };
}

function overrideFromState(
  state: NotificationQuietHoursState | undefined,
): QuietHoursOverride {
  const override = state?.override;
  if (!override || !state?.schedule?.enabled) return null;
  if (override.kind === "today") {
    return { type: "today", resumeAt: Date.parse(override.expiresAt) };
  }
  return {
    type: "timed",
    startedAt: Date.parse(override.startsAt),
    endsAt: Date.parse(override.expiresAt),
  };
}

export function useQuietHoursSettings({ enabled }: { enabled: boolean }) {
  const queryClient = useQueryClient();
  const userId = useAuthStore((state) => state.user?.id ?? null);
  const query = useNotificationQuietHours({ enabled });
  const upsertMutation = useUpsertNotificationQuietHours();
  const disableMutation = useDisableNotificationQuietHours();
  const setOverrideMutation = useSetNotificationQuietHoursOverride();
  const removeOverrideMutation = useRemoveNotificationQuietHoursOverride();
  const deviceTimeZone = useMemo(() => getDeviceTimeZone(), []);
  const quietHoursKey = notificationKeys.quietHours(userId);
  const quietHoursKeyRef = useRef(quietHoursKey);
  quietHoursKeyRef.current = quietHoursKey;

  const upsertAsyncRef = useRef(upsertMutation.mutateAsync);
  upsertAsyncRef.current = upsertMutation.mutateAsync;
  const disableAsyncRef = useRef(disableMutation.mutateAsync);
  disableAsyncRef.current = disableMutation.mutateAsync;
  const setOverrideAsyncRef = useRef(setOverrideMutation.mutateAsync);
  setOverrideAsyncRef.current = setOverrideMutation.mutateAsync;
  const removeOverrideAsyncRef = useRef(removeOverrideMutation.mutateAsync);
  removeOverrideAsyncRef.current = removeOverrideMutation.mutateAsync;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  const state = query.data;
  const serverSchedule = useMemo(() => scheduleFromState(state), [state]);
  const timeZone = state?.schedule?.timezone ?? deviceTimeZone;
  const timeZoneRef = useRef(timeZone);
  timeZoneRef.current = timeZone;

  const [localSchedule, setLocalSchedule] = useState<QuietHoursSchedule | null>(
    null,
  );
  const localScheduleRef = useRef<QuietHoursSchedule | null>(null);
  const [saveStatus, setSaveStatus] = useState<QuietHoursSaveStatus>("saved");
  const saveStatusRef = useRef<QuietHoursSaveStatus>("saved");
  saveStatusRef.current = saveStatus;
  const [saveError, setSaveError] = useState<string | null>(null);

  const editVersionRef = useRef(0);
  const timerRef = useRef<number | null>(null);
  const chainRef = useRef<Promise<void>>(Promise.resolve());
  const disablePendingRef = useRef(false);
  const accountIdRef = useRef(userId);

  const schedule = localSchedule ?? serverSchedule ?? DEFAULT_SCHEDULE;
  const scheduleRef = useRef(schedule);
  scheduleRef.current = schedule;
  const override = useMemo(() => overrideFromState(state), [state]);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  // The quiet-hours state belongs to the signed-in account. When the
  // account changes (sign-out, switch), any edit still waiting in the
  // debounce, and any queued work on the mutation chain, belong to the
  // account that left: discard it so it can never be saved for (or shown
  // to) the next account.
  useEffect(() => {
    const previous = accountIdRef.current;
    accountIdRef.current = userId;
    if (previous === userId) return;
    clearTimer();
    localScheduleRef.current = null;
    setLocalSchedule(null);
    disablePendingRef.current = false;
    editVersionRef.current = 0;
    setSaveStatus("saved");
    setSaveError(null);
  }, [userId, clearTimer]);

  const enqueue = useCallback(<T>(operation: () => Promise<T>): Promise<T> => {
    const task = chainRef.current.then(operation);
    chainRef.current = task.then(
      () => undefined,
      () => undefined,
    );
    return task;
  }, []);

  /**
   * Sends the latest pending schedule and keeps the chain serialized. A
   * drain started under one account must not continue once the account
   * changed: `expectedAccountId` is checked before every request and every
   * state update, so a stale completion never changes the next account's
   * save status or error.
   */
  const drainSchedule = useCallback(
    async (expectedAccountId?: string | null) => {
      const isCurrent = () =>
        expectedAccountId === undefined ||
        accountIdRef.current === expectedAccountId;
      const requestAccountId = expectedAccountId ?? accountIdRef.current;
      while (localScheduleRef.current) {
        if (!isCurrent()) return;
        const pending = localScheduleRef.current;
        const version = editVersionRef.current;
        try {
          if (!pending.enabled && disablePendingRef.current) {
            // One server operation turns the schedule off and clears any
            // temporary override, keeping the saved times.
            await disableAsyncRef.current({ accountId: requestAccountId });
            disablePendingRef.current = false;
          } else {
            const payload: UpsertNotificationQuietHours = {
              timezone: timeZoneRef.current,
              startTime: formatApiTime(pending.start),
              endTime: formatApiTime(pending.end),
              enabled: pending.enabled,
            };
            await upsertAsyncRef.current({
              accountId: requestAccountId,
              input: payload,
            });
          }
        } catch (error) {
          if (isCurrent()) {
            setSaveStatus("error");
            setSaveError(getApiError(error).message);
          }
          throw error;
        }
        if (!isCurrent()) return;
        if (editVersionRef.current === version) {
          localScheduleRef.current = null;
          setLocalSchedule(null);
          setSaveStatus("saved");
          setSaveError(null);
          break;
        }
        setSaveStatus("saving");
      }
    },
    [],
  );

  const flushSchedule = useCallback((): Promise<void> => {
    clearTimer();
    const accountId = accountIdRef.current;
    return enqueue(() => drainSchedule(accountId));
  }, [clearTimer, drainSchedule, enqueue]);

  const setSchedule = useCallback(
    (next: QuietHoursSchedule) => {
      if (!enabledRef.current) return;
      const currentState =
        queryClient.getQueryData<NotificationQuietHoursState>(
          quietHoursKeyRef.current,
        );
      if (!currentState) return;
      const current = localScheduleRef.current ?? scheduleRef.current;
      const unchanged =
        current.start === next.start &&
        current.end === next.end &&
        current.enabled === next.enabled;
      // An unchanged draft is allowed to retry after a failed save, so a
      // transient error can be retried without nudging a value first.
      const retryingFailedSave =
        saveStatusRef.current === "error" && localScheduleRef.current !== null;
      if (unchanged && !retryingFailedSave) {
        return;
      }
      const wasPending = localScheduleRef.current !== null;
      const turningOff = current.enabled && !next.enabled;
      if (turningOff) {
        // A pure turn-off uses the single disable operation; if another
        // schedule edit is already pending, the PUT below carries both the
        // new times and disabled state (and clears the override atomically).
        disablePendingRef.current = !wasPending;
        if (currentState.override) {
          queryClient.setQueryData<NotificationQuietHoursState>(
            quietHoursKeyRef.current,
            {
              ...currentState,
              override: null,
              active: false,
              windowEndsAt: null,
            },
          );
        }
      } else if (next.enabled) {
        disablePendingRef.current = false;
      } else if (!unchanged) {
        disablePendingRef.current = false;
      }
      editVersionRef.current += 1;
      localScheduleRef.current = next;
      setLocalSchedule(next);
      setSaveError(null);
      setSaveStatus("saving");
      clearTimer();
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        const flushAccountId = accountIdRef.current;
        void enqueue(() => drainSchedule(flushAccountId)).catch(
          () => undefined,
        );
      }, SAVE_DEBOUNCE_MS);
    },
    [clearTimer, drainSchedule, enqueue, queryClient],
  );

  const setOverride = useCallback(
    async (
      input: ApiNotificationQuietHoursOverride,
    ): Promise<QuietHoursOverride> => {
      clearTimer();
      const accountId = accountIdRef.current;
      return await enqueue(async () => {
        if (accountIdRef.current !== accountId) {
          const stale: ApiError = {
            status: 401,
            code: "AUTH_STALE",
            message: "The account changed.",
          };
          throw stale;
        }
        await drainSchedule(accountId);
        const nextState = await setOverrideAsyncRef.current({
          accountId,
          input,
        });
        return overrideFromState(nextState);
      });
    },
    [clearTimer, drainSchedule, enqueue],
  );

  const removeOverride = useCallback(async (): Promise<void> => {
    clearTimer();
    const accountId = accountIdRef.current;
    await enqueue(async () => {
      if (accountIdRef.current !== accountId) return;
      await drainSchedule(accountId);
      await removeOverrideAsyncRef.current({ accountId });
    });
  }, [clearTimer, drainSchedule, enqueue]);

  const overrideExpired = useCallback(() => {
    queryClient.setQueryData<NotificationQuietHoursState>(
      quietHoursKeyRef.current,
      (current) => (current ? { ...current, override: null } : current),
    );
    void queryClient.invalidateQueries({
      queryKey: quietHoursKeyRef.current,
    });
  }, [queryClient]);

  // Leaving the page while an edit is still debounced must not drop it.
  useEffect(
    () => () => {
      if (timerRef.current !== null) {
        const shouldFlush =
          enabledRef.current && localScheduleRef.current !== null;
        clearTimer();
        if (shouldFlush) void flushSchedule().catch(() => undefined);
      }
    },
    [clearTimer, flushSchedule],
  );

  const refetchQuietHours = query.refetch;
  const retry = useCallback(() => {
    void refetchQuietHours();
  }, [refetchQuietHours]);

  // A browser that looks signed in sees the loading skeleton while the
  // quiet-hours answer is on its way, instead of the default schedule: the
  // session check may still be running (`enabled` is false until it answers,
  // yet the hint says the page will be signed in), so the static 22:00–07:00
  // default would flash before the real state arrives.
  const looksSignedIn = enabled || authStore.hasSessionHint();

  return {
    schedule,
    override,
    timeZone,
    hasSavedSchedule: Boolean(state?.schedule),
    saveStatus,
    saveError,
    isLoading: looksSignedIn && query.isPending,
    isError: query.isError,
    retry,
    retrySave: flushSchedule,
    setSchedule,
    setOverride,
    removeOverride,
    overrideExpired,
  };
}
