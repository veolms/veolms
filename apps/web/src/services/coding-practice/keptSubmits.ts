import type { QueryClient } from "@tanstack/react-query";
import {
  openSubmitScreens,
  pendingSubmitIds,
  readPendingSubmit,
  sameSubmit,
  writePendingSubmit,
} from "../../coding-practice/learner/deviceStore";
import {
  getApiError,
  isFinalRefusal,
  type ApiError,
} from "../../lib/api-error";
import { challengeKeys, getChallengeError } from "../coding-challenge";
import { codingKeys } from "./coding-practice.keys";
import { codingPracticeService } from "./coding-practice.service";

export const VERSION_CHANGED = "CODING_VERSION_CHANGED";
/** For an answer that waited until its question was another one. */
export const OUTDATED_TEXT =
  "The question changed before your last answer reached us, so that answer did not count. Your code is saved. Check it and submit again.";

/**
 * Whether a submit can never count, however often it is sent. A 409 is often
 * only "not now" (a day that is closed, a running quick check): the answer
 * stays, and goes out when its question opens again.
 */
export const isRefusedForGood = ({ status, code }: ApiError) =>
  status === 409
    ? code === VERSION_CHANGED || code === "CODING_ATTEMPT_CONFLICT"
    : isFinalRefusal(status);

/** "Too many requests" says how long it lasts; otherwise null. */
export function waitOf(error: ApiError): number | null {
  if (error.status !== 429) return null;
  const { details } = getChallengeError(error);
  const seconds = (details as { retryAfterSeconds?: unknown } | undefined)
    ?.retryAfterSeconds;
  // A little after the limit ends, never in the same second.
  return typeof seconds === "number" ? (seconds + 2) * 1000 : 120_000;
}

export const submitKeyOf = (assignmentId: string) =>
  [...codingKeys.all, "submit", assignmentId] as const;

/**
 * Offline every press of Submit waits, and all of them would go out once back
 * online, each as a try. Only the newest may: this person's older ones of this
 * question are dropped before it is sent.
 */
export function dropWaitingSubmits(
  queryClient: QueryClient,
  assignmentId: string,
  userId: string | undefined,
) {
  const cache = queryClient.getMutationCache();
  for (const waiting of cache.findAll({
    mutationKey: submitKeyOf(assignmentId),
    predicate: ({ state, meta }) => state.isPaused && meta?.userId === userId,
  }))
    cache.remove(waiting);
}

// A refusal that may pass later is not asked again before the next visit.
const refusedNow = new Set<string>();
let waitUntil = 0;
let sending = false;

/**
 * Sends what this account's submits left on the device, from any page: the
 * learner may never open that question again. Questions on screen send their
 * own. `onLost` hears of an answer that can no longer count.
 */
export async function sendKeptSubmits(
  queryClient: QueryClient,
  userId: string,
  isStillSignedIn: () => boolean,
  onLost: (message: string) => void,
) {
  if (sending || Date.now() < waitUntil) return;
  sending = true;
  try {
    for (const assignmentId of pendingSubmitIds(userId)) {
      const kept = readPendingSubmit(userId, assignmentId);
      if (!isStillSignedIn()) return;
      if (
        !kept ||
        refusedNow.has(kept.attemptId ?? assignmentId) ||
        openSubmitScreens.has(assignmentId) ||
        queryClient.isMutating({ mutationKey: submitKeyOf(assignmentId) })
      )
        continue;
      const forget = () => {
        const saved = readPendingSubmit(userId, assignmentId);
        if (saved && sameSubmit(saved, kept))
          writePendingSubmit(userId, assignmentId, null);
      };
      try {
        await codingPracticeService.submit(assignmentId, kept);
        forget();
        void queryClient.invalidateQueries({ queryKey: codingKeys.all });
        void queryClient.invalidateQueries({ queryKey: challengeKeys.all });
      } catch (caught) {
        const error = getApiError(caught);
        const wait = waitOf(error);
        if (wait !== null) {
          waitUntil = Date.now() + wait;
          return;
        }
        if (isRefusedForGood(error)) {
          forget();
          onLost(
            error.code === VERSION_CHANGED
              ? OUTDATED_TEXT
              : `An answer you gave earlier did not count. ${error.message}`,
          );
        } else if (error.status === 409) {
          refusedNow.add(kept.attemptId ?? assignmentId);
        } else {
          // No connection, or a server in trouble: the next look tries again.
          return;
        }
      }
    }
  } finally {
    sending = false;
  }
}
