import {
  notificationsService,
  QUIET_HOURS,
} from "../services/notifications/notifications.service";
import { isActionPending } from "../services/waitingActions";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type {
  NotificationQuietHoursOverride as ApiNotificationQuietHoursOverride,
  NotificationQuietHoursState,
  UpsertNotificationQuietHours,
} from "@veolms/contracts";

import { getApiError, type ApiError } from "../lib/api-error";
import { getDeviceTimeZone } from "../lib/device-time-zone";
import type { QuietHoursSchedule } from "../lib/quiet-hours";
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
} from "./DailyQuietHoursCard";

const DEFAULT_SCHEDULE: QuietHoursSchedule = {
  start: 22 * 60,
  end: 7 * 60,
  enabled: false,
};
const SAVE_DEBOUNCE_MS = 600;

// One serialized save queue per account survives Settings remounts, so a
// debounced PUT flushed by a departing hook instance always completes before
// any save from the next instance for that account.
const quietHoursSaveQueues = new Map<string, Promise<void>>();
// The latest unsaved draft also survives remounts, so a new editor drafts the
// pending values instead of stale cached ones and cannot overwrite a save
// that has not returned yet.
const quietHoursPendingDrafts = new Map<string, QuietHoursSchedule>();
// Whether the pending draft for an account came from a pure turn-off (which
// must use the disable endpoint) or a combined edit+disable (which uses PUT).
const quietHoursPendingDisableIntents = new Map<string, boolean>();
// The latest save outcome also survives remounts, so a remounted editor can
// show a failed save (and its Retry action) instead of an incorrect Saved
// state, and can observe the in-flight request's eventual outcome.
const quietHoursSaveStatuses = new Map<
  string,
  { status: QuietHoursSaveStatus; error: string | null }
>();
// The in-flight schedule save promise survives remounts for the same reason.
const quietHoursSavePromises = new Map<string, Promise<void>>();

function sharedDraftKey(accountId: string | null): string {
  return accountId ?? "guest";
}

function sameSchedule(
  left: QuietHoursSchedule,
  right: QuietHoursSchedule,
): boolean {
  return (
    left.start === right.start &&
    left.end === right.end &&
    left.enabled === right.enabled
  );
}

function clearSharedDraft(
  accountId: string | null,
  saved: QuietHoursSchedule,
): void {
  const key = sharedDraftKey(accountId);
  const current = quietHoursPendingDrafts.get(key);
  if (current && sameSchedule(current, saved)) {
    quietHoursPendingDrafts.delete(key);
    quietHoursPendingDisableIntents.delete(key);
  }
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T | PromiseLike<T>) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: Deferred<T>["resolve"];
  let reject!: Deferred<T>["reject"];
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

// Publish the schedule save outcome for a remounted editor without adding a
// second operation to the account's queue.
function trackScheduleSavePromise(
  accountId: string | null,
  task: Promise<void>,
): Promise<void> {
  const key = sharedDraftKey(accountId);
  quietHoursSavePromises.set(key, task);
  void task
    .then(
      () => undefined,
      () => undefined,
    )
    .finally(() => {
      if (quietHoursSavePromises.get(key) === task) {
        quietHoursSavePromises.delete(key);
      }
    });
  return task;
}

function enqueueQuietHoursSave<T>(
  accountId: string | null,
  operation: () => Promise<T>,
): Promise<T> {
  const key = sharedDraftKey(accountId);
  const previous = quietHoursSaveQueues.get(key) ?? Promise.resolve();
  const task = previous.then(operation);
  const tail = task.then(
    () => undefined,
    () => undefined,
  );
  quietHoursSaveQueues.set(key, tail);
  void tail.finally(() => {
    if (quietHoursSaveQueues.get(key) === tail)
      quietHoursSaveQueues.delete(key);
  });
  return task;
}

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
    () => quietHoursPendingDrafts.get(sharedDraftKey(userId)) ?? null,
  );
  const localScheduleRef = useRef<QuietHoursSchedule | null>(localSchedule);
  const [saveStatus, setSaveStatus] = useState<QuietHoursSaveStatus>(() => {
    const key = sharedDraftKey(userId);
    if (!quietHoursPendingDrafts.has(key)) return "saved";
    return quietHoursSaveStatuses.get(key)?.status ?? "saving";
  });
  const saveStatusRef = useRef<QuietHoursSaveStatus>("saved");
  saveStatusRef.current = saveStatus;
  const [saveError, setSaveError] = useState<string | null>(null);

  const editVersionRef = useRef(0);
  const timerRef = useRef<number | null>(null);
  const disablePendingRef = useRef(false);
  const accountIdRef = useRef<string | null>(null);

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
    if (previous !== null) {
      const previousKey = sharedDraftKey(previous);
      quietHoursPendingDrafts.delete(previousKey);
      quietHoursPendingDisableIntents.delete(previousKey);
    }
    const key = sharedDraftKey(userId);
    const pending = quietHoursPendingDrafts.get(key) ?? null;
    localScheduleRef.current = pending;
    setLocalSchedule(pending);
    disablePendingRef.current = pending
      ? (quietHoursPendingDisableIntents.get(key) ?? false)
      : false;
    if (!pending) quietHoursPendingDisableIntents.delete(key);
    editVersionRef.current = 0;
    if (pending) {
      const shared = quietHoursSaveStatuses.get(key) ?? {
        status: "saving" as QuietHoursSaveStatus,
        error: null,
      };
      setSaveStatus(shared.status);
      setSaveError(shared.error);
      const promise = quietHoursSavePromises.get(key);
      if (promise) {
        void promise
          .then(() => {
            if (accountIdRef.current !== userId) return;
            const latest = quietHoursSaveStatuses.get(key) ?? {
              status: "saved" as QuietHoursSaveStatus,
              error: null,
            };
            setSaveStatus(latest.status);
            setSaveError(latest.error);
            if (latest.status === "saved") {
              localScheduleRef.current = null;
              setLocalSchedule(null);
            }
          })
          .catch((error) => {
            if (accountIdRef.current !== userId) return;
            setSaveStatus("error");
            setSaveError(getApiError(error).message);
          });
      }
    } else {
      setSaveStatus("saved");
      setSaveError(null);
    }
  }, [userId, clearTimer]);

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
            quietHoursPendingDisableIntents.delete(
              sharedDraftKey(requestAccountId),
            );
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
          const message = getApiError(error).message;
          quietHoursSaveStatuses.set(sharedDraftKey(requestAccountId), {
            status: "error",
            error: message,
          });
          if (isCurrent()) {
            setSaveStatus("error");
            setSaveError(message);
          }
          throw error;
        }
        if (!isCurrent()) return;
        if (editVersionRef.current === version) {
          clearSharedDraft(requestAccountId, pending);
          const remainingDraft = quietHoursPendingDrafts.get(
            sharedDraftKey(requestAccountId),
          );
          localScheduleRef.current = null;
          setLocalSchedule(null);
          if (remainingDraft) {
            quietHoursSaveStatuses.set(sharedDraftKey(requestAccountId), {
              status: "saving",
              error: null,
            });
            if (isCurrent()) {
              setSaveStatus("saving");
              setSaveError(null);
            }
          } else {
            disablePendingRef.current = false;
            quietHoursPendingDisableIntents.delete(
              sharedDraftKey(requestAccountId),
            );
            setSaveStatus("saved");
            setSaveError(null);
            quietHoursSaveStatuses.set(sharedDraftKey(requestAccountId), {
              status: "saved",
              error: null,
            });
          }
          break;
        }
        quietHoursSaveStatuses.set(sharedDraftKey(requestAccountId), {
          status: "saving",
          error: null,
        });
        setSaveStatus("saving");
      }
    },
    [],
  );

  const flushSchedule = useCallback((): Promise<void> => {
    clearTimer();
    const accountId = accountIdRef.current;
    const task = trackScheduleSavePromise(
      accountId,
      enqueueQuietHoursSave(accountId, () => drainSchedule(accountId)),
    );
    return task;
  }, [clearTimer, drainSchedule]);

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
        // Keep the confirmed override in the cache until the server accepts
        // the disable, so a rejected request still shows its countdown and
        // Resume control.
        disablePendingRef.current = !wasPending;
      } else if (next.enabled) {
        disablePendingRef.current = false;
      } else if (!unchanged) {
        disablePendingRef.current = false;
      }
      const draftKey = sharedDraftKey(accountIdRef.current);
      quietHoursPendingDisableIntents.set(draftKey, disablePendingRef.current);
      editVersionRef.current += 1;
      localScheduleRef.current = next;
      quietHoursPendingDrafts.set(draftKey, next);
      quietHoursSaveStatuses.set(draftKey, {
        status: "saving",
        error: null,
      });
      setLocalSchedule(next);
      setSaveError(null);
      setSaveStatus("saving");
      clearTimer();
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        if (isActionPending(QUIET_HOURS)) {
          // An earlier edit is on its way: this one takes its place, or
          // it would be lost with the tab. It answers the earlier save.
          void notificationsService
            .upsertQuietHours(
              {
                timezone: timeZoneRef.current,
                startTime: formatApiTime(next.start),
                endTime: formatApiTime(next.end),
                enabled: next.enabled,
              },
              accountIdRef.current,
            )
            .catch(() => undefined);
          return;
        }
        void flushSchedule().catch(() => undefined);
      }, SAVE_DEBOUNCE_MS);
    },
    [clearTimer, flushSchedule, queryClient],
  );

  const setOverride = useCallback(
    async (
      input: ApiNotificationQuietHoursOverride,
    ): Promise<QuietHoursOverride> => {
      clearTimer();
      const accountId = accountIdRef.current;
      // Publish the schedule drain's outcome for an editor that remounts
      // while this operation is queued, without adding another queue step.
      const drainDeferred = localScheduleRef.current
        ? createDeferred<void>()
        : null;
      if (drainDeferred) {
        trackScheduleSavePromise(accountId, drainDeferred.promise);
      }
      return await enqueueQuietHoursSave(accountId, async () => {
        if (accountIdRef.current !== accountId) {
          const stale: ApiError = {
            status: 401,
            code: "AUTH_STALE",
            message: "The account changed.",
          };
          drainDeferred?.resolve();
          throw stale;
        }
        try {
          await drainSchedule(accountId);
          drainDeferred?.resolve();
        } catch (error) {
          drainDeferred?.reject(error);
          throw error;
        }
        const nextState = await setOverrideAsyncRef.current({
          accountId,
          input,
        });
        return overrideFromState(nextState);
      });
    },
    [clearTimer, drainSchedule],
  );

  const removeOverride = useCallback(async (): Promise<boolean> => {
    clearTimer();
    const accountId = accountIdRef.current;
    const draftKey = sharedDraftKey(accountId);
    const drainDeferred = localScheduleRef.current
      ? createDeferred<void>()
      : null;
    if (drainDeferred) {
      trackScheduleSavePromise(accountId, drainDeferred.promise);
    }
    return await enqueueQuietHoursSave(accountId, async () => {
      if (accountIdRef.current !== accountId) {
        drainDeferred?.resolve();
        return false;
      }
      // Resume restores quiet hours. A pure pending disable is discarded and
      // not retried; a combined time edit + disable keeps its changed times,
      // cancelling only the disable so the edit can still save or retry.
      if (localScheduleRef.current && !localScheduleRef.current.enabled) {
        if (disablePendingRef.current) {
          const discarded = localScheduleRef.current;
          clearTimer();
          clearSharedDraft(accountId, discarded);
          const hasNewerDraft = quietHoursPendingDrafts.has(draftKey);
          localScheduleRef.current = null;
          disablePendingRef.current = false;
          editVersionRef.current += 1;
          setLocalSchedule(null);
          const status = hasNewerDraft ? "saving" : "saved";
          setSaveStatus(status);
          setSaveError(null);
          quietHoursSaveStatuses.set(draftKey, {
            status,
            error: null,
          });
        } else {
          const latestDraft =
            quietHoursPendingDrafts.get(draftKey) ?? localScheduleRef.current;
          const kept = { ...latestDraft, enabled: true };
          localScheduleRef.current = kept;
          quietHoursPendingDrafts.set(draftKey, kept);
          quietHoursPendingDisableIntents.set(draftKey, false);
          disablePendingRef.current = false;
          editVersionRef.current += 1;
          setLocalSchedule(kept);
          setSaveStatus("saving");
          setSaveError(null);
          quietHoursSaveStatuses.set(draftKey, {
            status: "saving",
            error: null,
          });
        }
      }
      try {
        if (localScheduleRef.current) {
          await drainSchedule(accountId);
        }
        drainDeferred?.resolve();
      } catch (error) {
        drainDeferred?.reject(error);
        throw error;
      }
      const nextState = await removeOverrideAsyncRef.current({ accountId });
      return Boolean(nextState?.active);
    });
  }, [clearTimer, drainSchedule]);

  const refetchQuietHours = query.refetch;
  const overrideExpired = useCallback(async (): Promise<boolean> => {
    const expectedAccountId = accountIdRef.current;
    try {
      const result = await refetchQuietHours();
      if (accountIdRef.current !== expectedAccountId) return false;
      if (result.error) return false;
      return !result.data?.override;
    } catch {
      return false;
    }
  }, [refetchQuietHours]);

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
    active: Boolean(state?.active),
    windowEndsAt: state?.windowEndsAt ? Date.parse(state.windowEndsAt) : null,
    hasSavedSchedule: Boolean(state?.schedule),
    saveStatus,
    saveError,
    isLoading: looksSignedIn && query.isPending,
    // A failed refresh keeps the saved times: only having none is an error.
    isError: query.isError && !query.data,
    retry,
    refresh: retry,
    retrySave: flushSchedule,
    setSchedule,
    setOverride,
    removeOverride,
    overrideExpired,
  };
}
