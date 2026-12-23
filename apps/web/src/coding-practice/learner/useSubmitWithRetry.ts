import { useCallback, useEffect, useRef, useState } from "react";
import type {
  CodingLesson,
  SubmitCodingRequest,
  SubmitCodingResponse,
} from "@veolms/contracts";
import { getApiError } from "../../lib/api-error";
import {
  useCodingSubmissions,
  useRefreshAfterCodingCheck,
  useSubmitCoding,
} from "../../services/coding-practice";
import { readPendingSubmit, writePendingSubmit } from "./deviceStore";
import { COULD_NOT_CHECK_TEXT } from "./serverCheck";

export type SubmitOutcome =
  | { kind: "passed"; response: SubmitCodingResponse }
  | { kind: "failed"; response: SubmitCodingResponse }
  /** A passing node or function run: the server is re-running it. Counts are from this device. */
  | { kind: "checking"; passedCount: number; totalCount: number }
  /** The server's result is not the one this device got; the response is the server's. */
  | { kind: "different"; response: SubmitCodingResponse }
  | { kind: "saving"; passed: boolean }
  | { kind: "updated" }
  | { kind: "error"; message: string };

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
  onSolvedLate?: () => void,
) {
  const assignmentId = lesson.assignment.id;
  const mutation = useSubmitCoding(lesson);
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
  const resend = useRef<(payload: SubmitCodingRequest, runOf?: number) => void>(
    () => {},
  );
  // The run that left the waiting submit on the device: every retry keeps it.
  const waitingRun = useRef<number | null>(null);

  /** The server's word on a submit, or that it is still checking. */
  const answered = useCallback(
    (
      response: SubmitCodingResponse,
      runOf: number,
      local?: SubmitCodingRequest,
    ) => {
      const { status, agreed } = response.check;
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
            : {
                kind: response.passed
                  ? "passed"
                  : agreed === false
                    ? "different"
                    : "failed",
                response,
              },
        );
      }
      recorded.current(response);
    },
    [],
  );

  // The stream tells the page when a check ends. Without it (no stream, or
  // one that missed it) the submit list is read every 10 s, then every
  // minute. The page never stops looking while the server still owns the
  // check: only the server's "checked" or "error" ends it.
  const submissions = useCodingSubmissions(watching ? assignmentId : null, {
    pollSince: watching?.since,
  });
  const row = watching
    ? submissions.data?.find(
        (item) => item.id === watching.response.submissionId,
      )
    : undefined;
  useEffect(() => {
    if (!watching || !row || row.status === "checking") return;
    refreshAfterCheck();
    // A newer run has started since: its screen is not this verdict's, but a
    // pass is still a solve (the practice timer must stop).
    if (watching.run !== run.current) {
      if (row.status === "checked" && row.passed) solved.current?.();
      setWatching(null);
      return;
    }
    answered(
      {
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
      },
      watching.run,
    );
  }, [watching, row, answered, refreshAfterCheck]);
  const send = useCallback(
    (sent: SubmitCodingRequest, retryOf?: number) => {
      if (timer.current) window.clearTimeout(timer.current);
      // One id per submit: every retry, and a submit left on the device,
      // keeps it, so the server stores the submit once.
      const payload = sent.attemptId
        ? sent
        : { ...sent, attemptId: crypto.randomUUID() };
      // A retry is still the run it first went out in; only a new submit starts a run.
      const sentIn = retryOf ?? ++run.current;
      mutation.mutate(payload, {
        onSuccess: (response) => {
          writePendingSubmit(assignmentId, null);
          waitingRun.current = null;
          attempt.current = 0;
          // A newer run has started: keep its screen, still count a solve.
          if (sentIn !== run.current) {
            refreshAfterCheck();
            if (response.check.status === "checked" && response.passed)
              solved.current?.();
            return;
          }
          answered(response, sentIn, payload);
        },
        onError: (error) => {
          const current = sentIn === run.current;
          const apiError = getApiError(error);
          const status = apiError.status;
          if (status === 409) {
            writePendingSubmit(assignmentId, null);
            waitingRun.current = null;
            if (current) setOutcome({ kind: "updated" });
            return;
          }
          if (
            typeof status === "number" &&
            status >= 400 &&
            status < 500 &&
            status !== 408
          ) {
            writePendingSubmit(assignmentId, null);
            waitingRun.current = null;
            if (current)
              setOutcome({ kind: "error", message: apiError.message });
            return;
          }
          // Offline, a timeout or a busy server: keep it and try again.
          writePendingSubmit(assignmentId, payload);
          waitingRun.current = sentIn;
          if (current)
            setOutcome({
              kind: "saving",
              passed:
                payload.results.length > 0 &&
                payload.results.every((result) => result.passed),
            });
          const delay =
            RETRY_DELAYS_MS[
              Math.min(attempt.current, RETRY_DELAYS_MS.length - 1)
            ]!;
          attempt.current += 1;
          timer.current = window.setTimeout(
            () => resend.current(payload, sentIn),
            delay,
          );
        },
      });
    },
    [assignmentId, mutation, answered, refreshAfterCheck],
  );
  resend.current = send;

  // A submit left on the device by an earlier visit goes out now.
  useEffect(() => {
    const pending = readPendingSubmit(assignmentId);
    if (pending && pending.versionId === lesson.exercise.versionId) {
      // Its run is fixed now, so a back-online resend while it is still out keeps it.
      const restored = ++run.current;
      waitingRun.current = restored;
      send(pending, restored);
    } else if (pending) writePendingSubmit(assignmentId, null);
    const onOnline = () => {
      const waiting = readPendingSubmit(assignmentId);
      if (waiting) send(waiting, waitingRun.current ?? undefined);
    };
    window.addEventListener("online", onOnline);
    return () => {
      window.removeEventListener("online", onOnline);
      if (timer.current) window.clearTimeout(timer.current);
    };
    // Once per opened exercise.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assignmentId]);

  return {
    submit: (payload: SubmitCodingRequest) => send(payload),
    sending: mutation.isPending,
    outcome,
    clearOutcome: () => {
      run.current += 1;
      setOutcome(null);
    },
  };
}
