import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  CODING_LIMITS,
  type CodingLesson,
  type SubmitCodingRequest,
  type SubmitCodingResponse,
} from "@veolms/contracts";
import { getApiError, isFinalRefusal } from "../../lib/api-error";
import { useCurrentUser } from "../../services/auth";
import {
  dropWaitingSubmits,
  isRefusedForGood,
  OUTDATED_TEXT,
  useCodingAttempt,
  useCodingSubmissions,
  useRefreshAfterCodingCheck,
  useSubmitCoding,
  VERSION_CHANGED,
  waitOf,
} from "../../services/coding-practice";
import {
  dropUnownedPendingSubmit,
  openSubmitScreens,
  readPendingSubmit,
  sameSubmit,
  writePendingSubmit,
} from "./deviceStore";
import {
  COULD_NOT_CHECK_TEXT,
  failedBigTests,
  serverDisagrees,
} from "./serverCheck";

type BigFailure = ReturnType<typeof failedBigTests>[number];

export type SubmitOutcome =
  | { kind: "passed"; response: SubmitCodingResponse }
  | { kind: "failed"; response: SubmitCodingResponse; big?: BigFailure[] }
  /** A passing node or function run: the server is re-running it. Counts are from this device. */
  | { kind: "checking"; passedCount: number; totalCount: number }
  /** The server's result is not the one this device got; the response is the server's. */
  | { kind: "different"; response: SubmitCodingResponse; big?: BigFailure[] }
  /** Kept on the device; `sendAt` once the server said when it takes more. */
  | {
      kind: "saving";
      passed: boolean;
      sendAt?: number;
      /** Not the answer just given: the one before it, which passed. */
      earlier?: boolean;
    }
  /** The answer before this one was sent and passed; this one's result stays. */
  | { kind: "earlierPassed" }
  | { kind: "updated" }
  | { kind: "error"; message: string };

const passedHere = ({ results }: SubmitCodingRequest) =>
  results.length > 0 && results.every((result) => result.passed);

const savingOutcome = (
  payload: SubmitCodingRequest,
  sendAt?: number,
): SubmitOutcome => ({
  kind: "saving",
  sendAt,
  passed: passedHere(payload),
});

/**
 * One answer of a question waits at a time. The newest does, but one that
 * passed is never given up for one that failed. The other one's coding time
 * is added.
 */
function whichWaits(
  kept: SubmitCodingRequest,
  given: SubmitCodingRequest,
  isOut: boolean,
): SubmitCodingRequest {
  const keepsPass =
    kept.versionId === given.versionId &&
    passedHere(kept) &&
    !passedHere(given);
  // Time in an answer that is given up, but whose request is out, is counted
  // by the server already.
  const counted = isOut && !keepsPass;
  const seconds =
    (given.activeSeconds ?? 0) + (counted ? 0 : (kept.activeSeconds ?? 0));
  return {
    ...(keepsPass ? kept : given),
    ...(seconds > 0
      ? {
          activeSeconds: Math.min(
            seconds,
            CODING_LIMITS.maxActiveSecondsPerSave,
          ),
        }
      : {}),
  };
}

const RETRY_DELAYS_MS = [5_000, 15_000, 45_000, 120_000];

/**
 * Sends a submit. When the server cannot be reached (offline, busy), the
 * result waits on the device and is sent again: on a timer, when the
 * browser is back online, and the next time the lesson opens.
 */
export function useSubmitWithRetry(
  lesson: CodingLesson,
  onRecorded: (response: SubmitCodingResponse) => void,
  /** An older submit passed after a newer run began: only the solve counts. */
  onSolvedLate?: (response: SubmitCodingResponse) => void,
) {
  const assignmentId = lesson.assignment.id;
  const { serverCases, versionId } = lesson.exercise;
  const mutation = useSubmitCoding(lesson);
  const queryClient = useQueryClient();
  // The saved submit belongs to the account that made it.
  const userId = useCurrentUser().data?.id;
  const userRef = useRef(userId);
  userRef.current = userId;
  const refreshAfterCheck = useRefreshAfterCodingCheck(lesson);
  const [outcome, setOutcome] = useState<SubmitOutcome | null>(null);
  // The submit whose server check is still running.
  const [watching, setWatching] = useState<{
    response: SubmitCodingResponse;
    /** When the page began watching (ms since 1970). */
    since: number;
    run: number;
  } | null>(null);
  // Counts the runs and sends: a verdict belongs to the run it was sent in.
  const run = useRef(0);
  const attempt = useRef(0);
  const timer = useRef<number | null>(null);
  const recorded = useRef(onRecorded);
  recorded.current = onRecorded;
  const solved = useRef(onSolvedLate);
  solved.current = onSolvedLate;
  // The retry timer sends again through this, not through `send` itself.
  const resend = useRef<
    (
      payload: SubmitCodingRequest,
      runOf?: number,
      withoutId?: boolean,
    ) => unknown
  >(() => {});
  // A request is out right now: a back-online resend waits for its answer.
  const inFlight = useRef(false);
  inFlight.current = mutation.isPending;
  // The same, but not while it waits for the internet.
  const isOut = useRef(false);
  isOut.current = mutation.isPending && !mutation.isPaused;
  // The run that left the waiting submit on the device: every retry keeps it.
  const waitingRun = useRef<number | null>(null);
  // The answer that waits is an earlier one, not the one just given.
  const [earlier, setEarlier] = useState(false);

  /**
   * The server's word on a submit whose result is no longer on the screen: a
   * pass still counts as a solve, and nothing else of it is shown.
   */
  const answeredLate = useCallback(
    (response: SubmitCodingResponse, runOf: number) => {
      const passed = response.check.status === "checked" && response.passed;
      if (passed) solved.current?.(response);
      if (runOf === -run.current)
        setOutcome(passed ? { kind: "earlierPassed" } : null);
    },
    [],
  );

  /** The server's word on a submit, or that it is still checking. */
  const answered = useCallback(
    (
      response: SubmitCodingResponse,
      runOf: number,
      local?: SubmitCodingRequest,
    ) => {
      const { status } = response.check;
      if (status === "checking") {
        setWatching({
          response,
          since: Date.now(),
          run: runOf,
        });
        setOutcome({
          kind: "checking",
          passedCount: local?.results.filter((item) => item.passed).length ?? 0,
          totalCount: local?.results.length ?? 0,
        });
      } else {
        setWatching(null);
        setOutcome(
          status === "error"
            ? { kind: "error", message: COULD_NOT_CHECK_TEXT }
            : response.passed
              ? { kind: "passed", response }
              : {
                  kind: serverDisagrees(response, serverCases)
                    ? "different"
                    : "failed",
                  response,
                  big: failedBigTests(response.check.results, serverCases),
                },
        );
      }
      recorded.current(response);
    },
    [serverCases],
  );

  // The stream tells the page when a check ends. Without it (no stream, or
  // one that missed it) the submit is read by its attempt id every 10 s, then
  // every minute. The page never stops looking while the server still owns
  // the check: only the server's "checked" or "error" ends it, or its word
  // that the submit is gone. An older API answers with no attempt id; its
  // submit is found in the submit list instead.
  const attemptId = watching?.response.attemptId ?? null;
  const pollSince = watching?.since;
  const attemptRead = useCodingAttempt(
    watching && attemptId ? assignmentId : null,
    attemptId,
    { pollSince },
  );
  const submissions = useCodingSubmissions(
    watching && !attemptId ? assignmentId : null,
    { pollSince },
  );
  const row = watching
    ? submissions.data?.find(
        (item) => item.id === watching.response.submissionId,
      )
    : undefined;
  // The server's word on the watched submit, once it is not "checking".
  const verdict = useMemo<SubmitCodingResponse | undefined>(() => {
    if (attemptRead.data) return attemptRead.data;
    if (!watching || !row) return undefined;
    return {
      ...watching.response,
      passed: row.passed,
      passedCount: row.passedCount,
      totalCount: row.totalCount,
      check: {
        ...watching.response.check,
        status: row.status,
        agreed: row.status === "checked" ? row.passed : null,
        results: row.results,
      },
    };
  }, [attemptRead.data, watching, row]);
  useEffect(() => {
    if (!watching || !verdict || verdict.check.status === "checking") return;
    refreshAfterCheck();
    // A newer run has started since: its screen is not this verdict's, but a
    // pass is still a solve (the practice timer must stop).
    if (watching.run !== run.current) {
      answeredLate(verdict, watching.run);
      setWatching(null);
      return;
    }
    answered(verdict, watching.run);
  }, [watching, verdict, answered, answeredLate, refreshAfterCheck]);
  useEffect(() => {
    // The server refused the read for good (the submit is gone, or no
    // access), even after it once said "checking": there is no verdict to
    // wait for, so say so instead of staying on "checking". A signed-out
    // session or "too many requests" is not final: polling goes on, quietly.
    if (!watching || !attemptRead.error) return;
    if (attemptRead.data && attemptRead.data.check.status !== "checking")
      return;
    if (!isFinalRefusal(getApiError(attemptRead.error).status)) return;
    if (watching.run === run.current)
      setOutcome({ kind: "error", message: COULD_NOT_CHECK_TEXT });
    setWatching(null);
  }, [watching, attemptRead.error, attemptRead.data]);

  /** Whether it is this answer that goes out, not one kept from before. */
  const send = useCallback(
    (
      sent: SubmitCodingRequest,
      retryOf?: number,
      withoutId = false,
    ): boolean => {
      if (timer.current) window.clearTimeout(timer.current);
      // One id per submit: every retry, and a submit left on the device,
      // keeps it, so the server stores the submit once.
      const given =
        sent.attemptId || withoutId
          ? sent
          : { ...sent, attemptId: crypto.randomUUID() };
      const kept =
        retryOf === undefined ? readPendingSubmit(userId, assignmentId) : null;
      const payload =
        kept && !sameSubmit(kept, given)
          ? whichWaits(kept, given, isOut.current)
          : given;
      const isGiven = sameSubmit(payload, given);
      if (retryOf === undefined) setEarlier(!isGiven);
      // Saved before it goes out, with its id: a reload or a back-online
      // resend before the answer comes sends this same submit, not a new one.
      const owner = userId;
      writePendingSubmit(owner, assignmentId, payload);
      // Cleared by this submit's own answer only, not by an older one's.
      const forget = () => {
        const saved = readPendingSubmit(owner, assignmentId);
        if (!saved || sameSubmit(saved, payload))
          writePendingSubmit(owner, assignmentId, null);
      };
      // A retry is still the run it first went out in; only a new submit starts
      // a run. An earlier answer sent in its place has that run's number below
      // zero: its verdict is never the one of the code on the screen.
      const sentIn = retryOf ?? (isGiven ? ++run.current : -++run.current);
      dropWaitingSubmits(queryClient, assignmentId, owner);
      mutation.mutate(payload, {
        onSuccess: (response) => {
          forget();
          waitingRun.current = null;
          attempt.current = 0;
          // A newer run has started: keep its screen, still count a solve.
          if (sentIn !== run.current) {
            refreshAfterCheck();
            answeredLate(response, sentIn);
            if (response.check.status === "checking")
              setWatching({ response, since: Date.now(), run: sentIn });
            return;
          }
          answered(response, sentIn, payload);
        },
        onError: (error) => {
          const current = sentIn === run.current;
          const apiError = getApiError(error);
          const status = apiError.status;
          // An API from before attempt ids refuses the new field as a bad
          // request. Keep the submit and send it once without the id.
          if (
            status === 400 &&
            apiError.code === "REQUEST_VALIDATION_FAILED" &&
            payload.attemptId
          ) {
            const plain = { ...payload };
            delete plain.attemptId;
            resend.current(plain, sentIn, true);
            return;
          }
          // Refused, for good or for now (409): asking again at once would
          // only hear it again. One that may pass later stays kept.
          if (isFinalRefusal(status)) {
            if (isRefusedForGood(apiError)) forget();
            waitingRun.current = null;
            if (sentIn === -run.current) setOutcome(null);
            if (current)
              setOutcome(
                apiError.code !== VERSION_CHANGED
                  ? { kind: "error", message: apiError.message }
                  : payload.versionId === versionId
                    ? { kind: "updated" }
                    : { kind: "error", message: OUTDATED_TEXT },
              );
            return;
          }
          // Offline, a timeout, a busy server, a signed-out session or "too
          // many requests": keep it and try again later.
          writePendingSubmit(owner, assignmentId, payload);
          waitingRun.current = sentIn;
          // "Too many requests" says itself when it takes more.
          const wait = waitOf(apiError);
          if (current || sentIn === -run.current)
            setOutcome(
              savingOutcome(
                payload,
                wait === null ? undefined : Date.now() + wait,
              ),
            );
          const delay =
            wait ??
            RETRY_DELAYS_MS[
              Math.min(attempt.current, RETRY_DELAYS_MS.length - 1)
            ]!;
          attempt.current += 1;
          // Only for the account that made it, even if the page changes account.
          timer.current = window.setTimeout(() => {
            if (userRef.current === owner) resend.current(payload, sentIn);
          }, delay);
        },
      });
      return isGiven;
    },
    [
      assignmentId,
      versionId,
      userId,
      mutation,
      queryClient,
      answered,
      answeredLate,
      refreshAfterCheck,
    ],
  );
  resend.current = send;

  // A submit this account left on the device by an earlier visit goes out now.
  // Only once the account is known, so it is never sent as someone else's.
  useEffect(() => {
    if (!userId) return;
    dropUnownedPendingSubmit(assignmentId);
    const pending = readPendingSubmit(userId, assignmentId);
    // Also when the question has changed since: the server may have counted it.
    if (pending) {
      // Its run is fixed now, so a back-online resend while it is still out keeps it.
      const restored = ++run.current;
      waitingRun.current = restored;
      send(pending, restored);
    }
    // Once per opened exercise and account.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assignmentId, userId]);
  // This screen sends its own; `KeptSubmits` sends the rest from any page.
  useEffect(() => {
    openSubmitScreens.add(assignmentId);
    return () => void openSubmitScreens.delete(assignmentId);
  }, [assignmentId]);
  useEffect(() => {
    const onOnline = () => {
      const waiting = readPendingSubmit(userRef.current, assignmentId);
      if (waiting && !inFlight.current)
        send(waiting, waitingRun.current ?? undefined);
    };
    window.addEventListener("online", onOnline);
    return () => {
      window.removeEventListener("online", onOnline);
      if (timer.current) window.clearTimeout(timer.current);
    };
    // Once per opened exercise.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assignmentId]);

  // Offline the request is held, and goes out from any page once back online:
  // nothing has answered yet, so say that it waits.
  const shown =
    mutation.isPaused && mutation.variables
      ? savingOutcome(mutation.variables)
      : outcome;
  return {
    submit: (payload: SubmitCodingRequest) => send(payload),
    sending: mutation.isPending && !mutation.isPaused,
    outcome:
      earlier && shown?.kind === "saving" ? { ...shown, earlier } : shown,
    clearOutcome: () => {
      run.current += 1;
      setOutcome(null);
    },
  };
}
