import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { onlineManager, useQueryClient } from "@tanstack/react-query";
import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { ClockIcon as Clock } from "@phosphor-icons/react/Clock";
import { WarningCircleIcon as WarningCircle } from "@phosphor-icons/react/WarningCircle";
import { AnimatePresence, motion, type Variants } from "motion/react";
import {
  fellShortOfFullMarks,
  isSameQuizAnswer,
  type QuizResult,
} from "@veolms/contracts";
import { Button } from "../components/Button";
import { LoadingSpinnerIcon } from "../components/LoadingSpinner";
import { getApiError, isNetworkFailure } from "../lib/api-error";
import {
  AutosaveStatus,
  isAutosaveUnsaved,
  useAutosync,
} from "../lib/autosync";
import { awaitFlushUntilSettledOrOffline } from "../lib/autosync/manager";
import { testConnection } from "../lib/connection";
import { courseKeys } from "../services/courses";
import { quizKeys } from "../services/quizzes";
import {
  isHandedInFromHere,
  saveQuizAnswers,
} from "../services/quizzes/kept-quizzes";
import { useWaitingActions } from "../services/waitingActions";
import {
  useIsQuizOnDevice,
  useMyQuizAssignments,
  useQuizAttempt,
  useQuizPricingPreview,
  useQuizResult,
} from "../services/quizzes/quizzes.queries";
import {
  useStartQuizAttempt,
  useSubmitQuizAttempt,
} from "../services/quizzes/quizzes.mutations";
import { QuizAttemptFooter } from "./attempt/QuizAttemptFooter";
import { QuizAttemptKeys } from "./attempt/QuizAttemptKeys";
import { QuizCountdownChip } from "./attempt/QuizCountdownChip";
import { useQuizClock, useQuizTimeExpired } from "./attempt/quizCountdown";
import { QuizPreviousAttemptsView } from "./attempt/QuizPreviousAttemptsView";
import {
  QuizProgressRail,
  type QuizRailState,
} from "./attempt/QuizProgressRail";
import { QuizQuestionView } from "./attempt/QuizQuestionView";
import { QuizResultView } from "./attempt/QuizResultView";
import {
  QUIZ_GUTTER,
  QUIZ_SECONDARY_ACTION,
  QuizNotice,
  QuizStage,
  QuizStageBar,
  QuizStageBody,
  QuizStatusChip,
} from "./attempt/QuizStage";
import { QuizStageMessage } from "./attempt/QuizStageMessage";
import { QuizSubmitDialog } from "./attempt/QuizSubmitDialog";
import {
  answeredQuestionCount,
  hasAnsweredEveryQuestion,
  hasRefusedAnswer,
  incompleteQuestions,
  isQuestionAnswered,
  serverClockOffsetMs,
  toBulkQuizAnswers,
  withoutOverLimitAnswers,
  type QuizAttemptDraft,
} from "./quizDraft";
import { QuizEnrollmentCard } from "./QuizEnrollmentCard";
import { holdPageReload } from "../lib/chunk-reload";
import { useOnlineStatus } from "../lib/useOnlineStatus";

/**
 * An error as a learner should read it. A request the server could not
 * accept comes back described in terms of its fields and schema; that is for
 * a developer, and what the learner can do with it is try again.
 */
function learnerQuizError(error: unknown) {
  const apiError = getApiError(error);
  return apiError.code === "REQUEST_VALIDATION_FAILED"
    ? "We could not accept that. Please check your answers and try again."
    : apiError.message;
}

/** A refused submit names the questions it is about as `/questions/<id>`. */
function firstRefusedQuestionId(error: unknown) {
  const apiError = getApiError(error);
  if (
    apiError.code !== "ANSWER_TOO_SHORT" &&
    apiError.code !== "ANSWER_TOO_LONG"
  ) {
    return null;
  }
  const details = apiError.details as
    { error?: { issues?: Array<{ path?: unknown }> } } | undefined;
  const path = details?.error?.issues?.[0]?.path;
  return typeof path === "string" ? path.replace(/^\/questions\//, "") : null;
}

/** Resolves when the browser is online again. */
function backOnline() {
  return new Promise<void>((resolve) => {
    const unsubscribe = onlineManager.subscribe((online) => {
      if (!online) return;
      unsubscribe();
      resolve();
    });
  });
}

/**
 * The next question comes in from the side the learner moved towards: from
 * the right going forward, from the left going back.
 */
const QUESTION_SLIDE: Variants = {
  enter: (direction: number) => ({ opacity: 0, x: direction < 0 ? -32 : 32 }),
  shown: { opacity: 1, x: 0 },
  leave: (direction: number) => ({ opacity: 0, x: direction < 0 ? 32 : -32 }),
};

interface QuizAttemptPanelProps {
  assignmentId: string;
  courseId?: string;
  quizTitle?: string;
  activeAttemptId?: string | null;
  maxAttempts?: number;
  /** Attempts the student has already made on this assignment. */
  attemptCount?: number;
  /** Best graded score so far, as a percentage. */
  bestScore?: number | null;
  /** The score that passes, as a percentage. */
  passPercentage: number;
  latestPassed?: boolean | null;
  onContinueCourse?: () => void;
  onBackToVideo?: () => void;
  /**
   * The learner leaves a quiz the teacher removed, once the lesson has been
   * asked again: the caller puts the lesson itself on screen. A quiz lesson
   * has no "back to video", so this is how it leaves the quiz view.
   */
  onQuizRemoved?: () => void;
  onPassed?: (result: QuizResult) => void;
  lessonBadge?: string;
}

export function QuizAttemptPanel({
  assignmentId,
  courseId,
  quizTitle,
  activeAttemptId = null,
  maxAttempts = 1,
  attemptCount = 0,
  bestScore = null,
  passPercentage,
  latestPassed = null,
  onContinueCourse,
  onBackToVideo,
  onQuizRemoved,
  onPassed,
  lessonBadge,
}: QuizAttemptPanelProps) {
  // Answers being chosen: the page is not reloaded under a quiz.
  useEffect(() => holdPageReload(), []);
  const [attemptId, setAttemptId] = useState(activeAttemptId);
  const [result, setResult] = useState<QuizResult | null>(null);
  // A first attempt starts as the quiz opens. Once the student has attempted
  // it, opening the quiz again only shows where they stand: starting another
  // attempt (and its timer) takes an explicit click.
  const [startConfirmed, setStartConfirmed] = useState(false);
  // The quiz was republished while this learner had it open, and their
  // attempt restarted on the new questions.
  const [restartedForUpdate, setRestartedForUpdate] = useState(false);
  // Staff deleted the quiz, or took it off the lesson, while it was open.
  const [saveFoundQuizRemoved, setSaveFoundQuizRemoved] = useState(false);
  const qc = useQueryClient();
  const awaitingStartConfirmation = attemptCount > 0 && !startConfirmed;
  const prevAssignmentIdRef = useRef(assignmentId);
  const startRequestedForAssignmentRef = useRef<string | null>(null);
  // An attempt whose result the student has moved on from. The parent's
  // `activeAttemptId` can still name it for a moment afterwards.
  const dismissedAttemptIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (prevAssignmentIdRef.current !== assignmentId) {
      prevAssignmentIdRef.current = assignmentId;
      startRequestedForAssignmentRef.current = null;
      dismissedAttemptIdRef.current = null;
      setAttemptId(activeAttemptId);
      setResult(null);
      setStartConfirmed(false);
      setRestartedForUpdate(false);
      setSaveFoundQuizRemoved(false);
      return;
    }
    if (
      !attemptId &&
      activeAttemptId &&
      !result &&
      activeAttemptId !== dismissedAttemptIdRef.current
    ) {
      setAttemptId(activeAttemptId);
    }
  }, [assignmentId, activeAttemptId, attemptId, result]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  // The answers could not be saved when the learner handed the quiz in.
  const [saveFailed, setSaveFailed] = useState(false);
  const [showSubmitConfirmation, setShowSubmitConfirmation] = useState(false);
  const expiryRefreshRef = useRef<string | null>(null);
  // Which way the learner last moved between questions: 1 forward, -1 back.
  const directionRef = useRef(1);
  // Where the question on screen is drawn: a key that changes the question
  // checks whether the focus is in there (see goToByKey).
  const questionAreaRef = useRef<HTMLDivElement>(null);
  // The question's heading takes the focus when the quiz opens: the button
  // that opened it is in the lesson list, where Enter would click it again
  // instead of moving on. After that, only when a key changes the question
  // while the focus is in the one that leaves (see goToByKey).
  const headingFocusPendingRef = useRef(true);
  // The heading on screen now. Going to the question already shown does not
  // remount it, so its ref is not called again: that case focuses this.
  // A leaving question's `null` is ignored, it would clear the new one.
  const currentHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const takeHeadingFocus = useCallback((heading: HTMLHeadingElement | null) => {
    if (heading) currentHeadingRef.current = heading;
    if (!heading || !headingFocusPendingRef.current) return;
    headingFocusPendingRef.current = false;
    heading.focus({ preventScroll: true });
  }, []);
  const start = useStartQuizAttempt();
  const {
    error: startError,
    isPending: isStarting,
    mutate: startAttempt,
    reset: resetStart,
  } = start;
  const submit = useSubmitQuizAttempt();
  // Handed in from this device: waits for internet, or was not accepted.
  const handedIn = useWaitingActions().find(
    ({ written }) => written?.kind === "quiz" && written.clientId === attemptId,
  );
  const isOnDevice = useIsQuizOnDevice(attemptId);
  const isOnline = useOnlineStatus();
  // Stays once it has waited: what comes next is its result, not the quiz.
  const [handedInId, setHandedInId] = useState<string | null>(null);
  if (handedIn && attemptId && handedInId !== attemptId) {
    setHandedInId(attemptId);
  }
  const wasHandedIn = attemptId !== null && handedInId === attemptId;
  const attemptQuery = useQuizAttempt(attemptId);
  const attempt = attemptQuery.data;
  // The server has closed this attempt — time ran out, or it was handed in
  // from another tab. Its result is shown instead of a dead-end error.
  const attemptErrorCode = attemptQuery.error
    ? getApiError(attemptQuery.error).code
    : null;
  const attemptClosed =
    Boolean(attemptId) &&
    !result &&
    (attemptErrorCode === "ATTEMPT_EXPIRED" ||
      attemptErrorCode === "ATTEMPT_NOT_ACTIVE" ||
      (attempt !== undefined && attempt.status !== "in_progress"));
  // A submit whose written answers the AI is still scoring: its result is
  // read again until it has a score.
  const checkingId = result?.beingChecked ? result.attemptId : null;
  const closedResultQuery = useQuizResult(
    attemptClosed ? attemptId : checkingId,
  );
  const polledResult =
    checkingId && closedResultQuery.data?.attemptId !== checkingId
      ? undefined
      : closedResultQuery.data;
  const shownResult = checkingId
    ? (polledResult ?? result)
    : (result ?? (attemptClosed ? (polledResult ?? null) : null));

  // An attempt the server graded by itself (time ran out with a passing
  // score, or the AI finished scoring after the submit) never went through
  // the submit below, so report the pass here.
  const closedResult = attemptClosed || checkingId ? polledResult : undefined;
  const reportedPassRef = useRef<string | null>(null);
  useEffect(() => {
    if (!closedResult?.passed) return;
    if (reportedPassRef.current === closedResult.attemptId) return;
    reportedPassRef.current = closedResult.attemptId;
    onPassed?.(closedResult);
  }, [closedResult, onPassed]);
  const myQuizAssignmentsQuery = useMyQuizAssignments({
    enabled: !courseId,
  });
  const resolvedCourseId =
    courseId ||
    myQuizAssignmentsQuery.data?.assignments.find((a) => a.id === assignmentId)
      ?.courseId ||
    "";
  const resolvedQuizTitle =
    quizTitle ||
    myQuizAssignmentsQuery.data?.assignments.find((a) => a.id === assignmentId)
      ?.quizTitle ||
    "Lesson Quiz";

  const pricingPreviewQuery = useQuizPricingPreview(
    resolvedCourseId || null,
    assignmentId,
    {
      enabled: Boolean(resolvedCourseId && !attemptId && !result),
    },
  );
  const preview = pricingPreviewQuery.data;

  const initialValue = useMemo<QuizAttemptDraft>(
    () => ({
      answers: attempt?.answers ?? {},
      currentQuestionId: attempt?.questions[0]?.id ?? null,
    }),
    [attempt?.answers, attempt?.questions],
  );
  const autosync = useAutosync<QuizAttemptDraft, { saved: true }>({
    key: {
      entity: "quiz-attempt",
      entityId: attemptId ?? "pending",
      scope: "answers",
    },
    initialValue,
    enabled: Boolean(attempt),
    // Partial drafts are saved too. Saving only a complete draft meant a
    // student who ran out of time one question short had nothing recorded.
    validate: (draft) => {
      if (!attempt) return { valid: false, message: "Quiz is still loading." };
      // Held back here, where the learner is shown why (see
      // QuizWrittenAnswer), instead of sent to be refused by the server.
      if (hasRefusedAnswer(attempt, draft)) {
        return { valid: false, message: "An answer needs changing." };
      }
      return true;
    },
    // A written answer over its maximum waits on its own (the server would
    // refuse the whole batch with it); every other answer keeps saving.
    sync: (draft) =>
      saveQuizAnswers(
        attempt!.id,
        toBulkQuizAnswers(withoutOverLimitAnswers(attempt!, draft)),
      ).catch((error: unknown) => {
        // The attempt is gone: see the restart below. Asking for it again
        // is what notices.
        if (getApiError(error).code === "QUIZ_REMOVED") {
          setSaveFoundQuizRemoved(true);
        }
        if (getApiError(error).code === "ATTEMPT_NOT_FOUND") {
          void attemptQuery.refetch();
        }
        throw error;
      }),
  });
  const isSavedHere = isOnDevice && autosync.status === "offline";
  const answersUnsaved = !isSavedHere && isAutosaveUnsaved(autosync.status);
  // The saved-state check clears the "couldn't save" notice once autosave
  // catches up on its own.
  useEffect(() => {
    if (autosync.status === "saved") setSaveFailed(false);
  }, [autosync.status]);
  const autosyncValue = autosync.value;
  const autosyncIsRestoring = autosync.isRestoring;
  const flushAutosync = autosync.flush;
  const discardAutosync = autosync.discard;
  const isAutosyncSaved = autosync.isSaved;
  const latestDraftRef = useRef(autosyncValue);
  latestDraftRef.current = autosyncValue;

  useEffect(() => {
    if (
      attemptId ||
      isStarting ||
      result ||
      awaitingStartConfirmation ||
      startRequestedForAssignmentRef.current === assignmentId
    )
      return;

    // A paid quiz the student has not bought: show the purchase card instead.
    if (preview && !preview.isEnrolled) {
      return;
    }

    startRequestedForAssignmentRef.current = assignmentId;
    startAttempt(assignmentId, { onSuccess: (next) => setAttemptId(next.id) });
  }, [
    assignmentId,
    attemptId,
    awaitingStartConfirmation,
    isStarting,
    preview,
    result,
    startAttempt,
  ]);

  // Saved once, when the last question gets its answer. Not on every edit
  // after that: a retry opens with every question answered, and a save per key
  // typed would run into the limit on saves. Edits go through the pause.
  const everyQuestionAnswered =
    Boolean(attempt) &&
    !autosyncIsRestoring &&
    hasAnsweredEveryQuestion(attempt!, autosyncValue);
  const savedWhenAnsweredRef = useRef(false);
  useEffect(() => {
    if (!everyQuestionAnswered) {
      savedWhenAnsweredRef.current = false;
      return;
    }
    if (savedWhenAnsweredRef.current) return;
    savedWhenAnsweredRef.current = true;
    void flushAutosync().catch(() => undefined);
  }, [everyQuestionAnswered, flushAutosync]);

  const refetchAttempt = attemptQuery.refetch;

  // Sent, perhaps from another tab or after the app was closed: asked for
  // again, the attempt is closed and its result is shown.
  const isSent = wasHandedIn && !handedIn && !result && !submit.isPending;
  useEffect(() => {
    if (isSent) void refetchAttempt();
  }, [isSent, refetchAttempt]);

  // An open attempt is removed when the author publishes new questions for
  // the quiz: the learner restarts on those, without using up an attempt.
  // The page that still had the old attempt open finds it gone and starts
  // again here, instead of stopping at "Unable to open this quiz".
  const attemptGone =
    Boolean(attemptId) &&
    !result &&
    !handedIn &&
    attemptErrorCode === "ATTEMPT_NOT_FOUND";
  useEffect(() => {
    if (!attemptGone) return;
    dismissedAttemptIdRef.current = attemptId;
    startRequestedForAssignmentRef.current = null;
    expiryRefreshRef.current = null;
    discardAutosync();
    resetStart();
    // Handed in from this device and refused: nothing was updated.
    setRestartedForUpdate(!wasHandedIn);
    // The count of attempts the page was given still includes the one that
    // is gone; without this it would stop to ask before starting.
    setStartConfirmed(!wasHandedIn);
    setAttemptId(null);
  }, [attemptGone, attemptId, discardAutosync, resetStart, wasHandedIn]);
  // Ticks once a second, but outside this component's state: only the
  // countdown is drawn again each second, and this panel when time runs out.
  const quizClock = useQuizClock(attempt?.expiresAt);

  // Counted against the server's clock: a device clock that is a few
  // minutes off used to end the quiz early or show time that was not there.
  const clockOffsetMs = serverClockOffsetMs(
    attempt?.serverNow,
    attemptQuery.dataUpdatedAt,
  );
  const expiresAtMs = attempt?.expiresAt ? Date.parse(attempt.expiresAt) : null;
  const timeExpired = useQuizTimeExpired(quizClock, expiresAtMs, clockOffsetMs);

  const submitAttempt = submit.mutateAsync;
  /** Hands in a quiz that is on this device; false for any other. */
  const handInFromDevice = useCallback(
    async (id: string, draft: QuizAttemptDraft, allowIncomplete: boolean) => {
      if (!(await isHandedInFromHere(id))) return false;
      const next = await submitAttempt({
        attemptId: id,
        allowIncomplete,
        answers: toBulkQuizAnswers(draft).answers,
      });
      setResult(next);
      discardAutosync();
      if (next.passed) onPassed?.(next);
      return true;
    },
    [discardAutosync, onPassed, submitAttempt],
  );
  useEffect(() => {
    if (
      !attempt ||
      !timeExpired ||
      attempt.status !== "in_progress" ||
      expiryRefreshRef.current === attempt.id
    )
      return;
    expiryRefreshRef.current = attempt.id;
    // Time is up: save what is there and hand the attempt in. The server
    // grades whatever was saved, so the answers given so far still count.
    setShowSubmitConfirmation(false);
    setIsSubmitting(true);
    void (async () => {
      try {
        const draft = withoutOverLimitAnswers(attempt, latestDraftRef.current);
        if (await handInFromDevice(attempt.id, draft, true)) return;
        await flushAutosync().catch(() => undefined);
        // Offline, the submit would be held and then sent together with the
        // held save, ahead of the newest answers. Wait for the connection,
        // save, and only then hand in.
        if (!onlineManager.isOnline()) {
          await backOnline();
          await flushAutosync().catch(() => undefined);
        }
        const next = await submitAttempt({ attemptId: attempt.id });
        setResult(next);
        discardAutosync();
        if (next.passed) onPassed?.(next);
      } catch {
        // Not reachable right now. Reloading the attempt shows its result
        // once the server has closed it.
        void refetchAttempt();
      } finally {
        setIsSubmitting(false);
      }
    })();
  }, [
    attempt,
    discardAutosync,
    flushAutosync,
    handInFromDevice,
    onPassed,
    refetchAttempt,
    submitAttempt,
    timeExpired,
  ]);

  const retry = () => {
    if (!shownResult || shownResult.attemptNumber >= maxAttempts) return;
    autosync.discard();
    dismissedAttemptIdRef.current = shownResult.attemptId;
    expiryRefreshRef.current = null;
    startRequestedForAssignmentRef.current = null;
    resetStart();
    setStartConfirmed(true);
    setResult(null);
    setAttemptId(null);
  };

  const quizRemoved =
    saveFoundQuizRemoved ||
    [
      startError,
      submit.error,
      attemptQuery.error,
      closedResultQuery.error,
    ].some((error) => error && getApiError(error).code === "QUIZ_REMOVED");
  // The lesson no longer lists the quiz once it has been asked again. Done on
  // "Back to lesson", not at once: refreshing now would swap the lesson under
  // the card before the learner has read it.
  const leavingRemovedQuizRef = useRef(false);
  const leaveRemovedQuiz = async () => {
    // A second press while the refresh runs does nothing.
    if (leavingRemovedQuizRef.current) return;
    leavingRemovedQuizRef.current = true;
    // Course first: the lesson must read as a video lesson before the quiz
    // leaves the lists, or the learner sees a quiz that is "not assigned".
    try {
      await qc.invalidateQueries({ queryKey: courseKeys.all });
      await qc.invalidateQueries({ queryKey: quizKeys.assignments() });
    } finally {
      leavingRemovedQuizRef.current = false;
      onQuizRemoved?.();
    }
  };
  // Its unsaved answers can never be saved: dropped, so they do not hold up
  // signing out.
  useEffect(() => {
    if (quizRemoved) discardAutosync();
  }, [quizRemoved, discardAutosync]);
  if (quizRemoved) {
    return (
      <QuizStageMessage
        lessonBadge={lessonBadge}
        onBackToVideo={() => void leaveRemovedQuiz()}
        backLabel="Back to lesson"
        role="alert"
        visual={
          <span className="grid size-12 place-items-center rounded-2xl bg-[color-mix(in_srgb,var(--quiz-negative)_13%,transparent)] text-(--quiz-negative)">
            <WarningCircle size={26} weight="duotone" aria-hidden="true" />
          </span>
        }
        title="This quiz was removed"
        actions={
          <Button
            motion="static"
            onClick={() => void leaveRemovedQuiz()}
            className={QUIZ_SECONDARY_ACTION}
          >
            Back to lesson
          </Button>
        }
      >
        Your teacher took this quiz away. Go back to the lesson to carry on.
      </QuizStageMessage>
    );
  }

  if (shownResult) {
    // After a retry: how many of the questions that were wrong last time are
    // right now. Read from the attempt just submitted, so not known after a
    // reload (the attempt is no longer held here).
    const wrongBefore =
      attempt?.id === shownResult.attemptId
        ? attempt.lastTry?.wrongQuestionIds
        : null;
    const reviewed = shownResult.answers;
    const fixed =
      wrongBefore?.length && reviewed
        ? {
            of: wrongBefore.length,
            fixed: wrongBefore.filter((id) =>
              reviewed.some(
                (a) =>
                  a.questionId === id &&
                  !fellShortOfFullMarks(a.pointsAwarded, a.pointsPossible),
              ),
            ).length,
          }
        : null;
    return (
      <QuizResultView
        result={shownResult}
        quizTitle={resolvedQuizTitle}
        fixed={fixed}
        maxAttempts={maxAttempts}
        lessonBadge={lessonBadge}
        onBackToVideo={onBackToVideo}
        onContinueCourse={onContinueCourse}
        onRetry={
          shownResult.attemptNumber < maxAttempts && !shownResult.beingChecked
            ? retry
            : undefined
        }
      />
    );
  }

  if (handedIn?.refused) {
    return (
      <QuizStageMessage
        lessonBadge={lessonBadge}
        onBackToVideo={onBackToVideo}
        role="alert"
        visual={
          <span className="grid size-12 place-items-center rounded-2xl bg-[color-mix(in_srgb,var(--quiz-negative)_13%,transparent)] text-(--quiz-negative)">
            <WarningCircle size={26} weight="duotone" aria-hidden="true" />
          </span>
        }
        title="Your quiz was not accepted"
      >
        {handedIn.refused} Your answers are still on this device.
      </QuizStageMessage>
    );
  }
  if (handedIn) {
    return (
      <QuizStageMessage
        lessonBadge={lessonBadge}
        onBackToVideo={onBackToVideo}
        role="status"
        visual={
          <span className="grid size-12 place-items-center rounded-2xl bg-[color-mix(in_srgb,var(--accent)_12%,transparent)] text-(--accent-ink,var(--accent))">
            <Clock size={26} weight="duotone" aria-hidden="true" />
          </span>
        }
        title={isOnline ? "Not sent yet, still trying" : "Waiting for internet"}
      >
        Your answers are saved on this device. They are sent and graded when the
        internet is back, also if you close the app.
      </QuizStageMessage>
    );
  }

  const apiError = startError ? getApiError(startError) : null;
  // A paid quiz the student has not bought yet. The server also reports this as
  // QUIZ_ENROLLMENT_REQUIRED if the attempt is started anyway.
  const isEnrollmentRequired = Boolean(
    !attemptId &&
    !isStarting &&
    ((preview && !preview.isEnrolled) ||
      apiError?.code === "QUIZ_ENROLLMENT_REQUIRED"),
  );

  if (isEnrollmentRequired && resolvedCourseId && !attemptId && !isStarting) {
    return (
      <QuizEnrollmentCard
        courseId={resolvedCourseId}
        assignmentId={assignmentId}
        quizTitle={resolvedQuizTitle}
        lessonBadge={lessonBadge}
        onBackToVideo={onBackToVideo}
        onEnrolled={() => {
          resetStart();
          startRequestedForAssignmentRef.current = null;
          void pricingPreviewQuery.refetch();
          startAttempt(assignmentId, {
            onSuccess: (next) => setAttemptId(next.id),
          });
        }}
      />
    );
  }

  if (!attemptId && !isStarting && !startError && awaitingStartConfirmation) {
    return (
      <QuizPreviousAttemptsView
        quizTitle={resolvedQuizTitle}
        attemptCount={attemptCount}
        maxAttempts={maxAttempts}
        bestScore={bestScore}
        passPercentage={passPercentage}
        latestPassed={latestPassed}
        lessonBadge={lessonBadge}
        onBackToVideo={onBackToVideo}
        onContinueCourse={onContinueCourse}
        onStart={
          attemptCount < maxAttempts ? () => setStartConfirmed(true) : undefined
        }
      />
    );
  }

  // For a closed attempt the only thing left to load is its result.
  const openingError =
    startError ??
    (attemptClosed ? closedResultQuery.error : attemptQuery.error);
  // A removed attempt is not an error to show: the quiz is restarting.
  if (openingError && !attemptGone) {
    const retryOpening = () => {
      if (startError) {
        resetStart();
        startRequestedForAssignmentRef.current = null;
      } else if (attemptClosed) {
        void closedResultQuery.refetch();
      } else {
        void attemptQuery.refetch();
      }
    };
    return (
      <QuizStageMessage
        lessonBadge={lessonBadge}
        onBackToVideo={onBackToVideo}
        role="alert"
        visual={
          <span className="grid size-12 place-items-center rounded-2xl bg-[color-mix(in_srgb,var(--quiz-negative)_13%,transparent)] text-(--quiz-negative)">
            <WarningCircle size={26} weight="duotone" aria-hidden="true" />
          </span>
        }
        title="Unable to open this quiz"
        actions={
          <Button
            motion="static"
            onClick={retryOpening}
            className={QUIZ_SECONDARY_ACTION}
          >
            Try again
          </Button>
        }
      >
        {learnerQuizError(openingError)}
      </QuizStageMessage>
    );
  }
  if (
    attemptQuery.isLoading ||
    isStarting ||
    !attempt ||
    attemptClosed ||
    attemptGone ||
    isSent
  ) {
    return (
      <QuizStageMessage
        lessonBadge={lessonBadge}
        onBackToVideo={onBackToVideo}
        role="status"
        label="Loading quiz"
        visual={
          <span className="text-(--muted)">
            <LoadingSpinnerIcon size={26} />
          </span>
        }
      />
    );
  }
  if (attempt.status !== "in_progress") {
    return (
      <QuizStageMessage
        lessonBadge={lessonBadge}
        onBackToVideo={onBackToVideo}
        title="This attempt is no longer active"
      >
        Go back to the video, then open the quiz again to see where you stand.
      </QuizStageMessage>
    );
  }
  const currentIndex = Math.max(
    0,
    attempt.questions.findIndex(
      (question) => question.id === autosync.value.currentQuestionId,
    ),
  );
  const question = attempt.questions[currentIndex]!;
  const selected = autosync.value.answers[question.id]?.selectedOptionIds ?? [];
  const complete = hasAnsweredEveryQuestion(attempt, autosync.value);
  const answered = attempt.questions.map((item) =>
    isQuestionAnswered(
      item,
      autosync.value,
      attempt.writtenScoredByAi === true,
    ),
  );
  const incomplete = incompleteQuestions(attempt, autosync.value);
  // A retry: what the last try got wrong and whether it is still unchanged.
  // A null list (the quiz shows no feedback) marks nothing.
  const lastTry = attempt.lastTry;
  const wrongLastTime = new Set(lastTry?.wrongQuestionIds ?? []);
  const railStates: QuizRailState[] = attempt.questions.map((item, index) => {
    if (!lastTry || !wrongLastTime.has(item.id)) {
      return answered[index] ? "answered" : "open";
    }
    const changed = !isSameQuizAnswer(
      autosync.value.answers[item.id],
      lastTry.answers[item.id],
    );
    return !changed ? "to_fix" : answered[index] ? "fixed" : "open";
  });
  const toFixCount = railStates.filter((state) => state === "to_fix").length;
  const nextToFix = (() => {
    for (let step = 1; step < railStates.length; step += 1) {
      const index = (currentIndex + step) % railStates.length;
      if (railStates[index] === "to_fix") return index;
    }
    return null;
  })();
  // Nothing is filled in when the last try left no answers to carry over
  // (a blank try, or one that only has a score).
  const answersCarried =
    lastTry !== null && Object.keys(lastTry.answers).length > 0;
  const unchangedSinceLastTry =
    lastTry !== null &&
    answersCarried &&
    attempt.questions.every((item) =>
      isSameQuizAnswer(
        autosync.value.answers[item.id],
        lastTry.answers[item.id],
      ),
    );
  const setSelected = (optionId: string) => {
    setSaveFailed(false);
    autosync.update((current) => {
      const existing = current.answers[question.id]?.selectedOptionIds ?? [];
      const next =
        question.questionType === "multiple_choice"
          ? existing.includes(optionId)
            ? existing.filter((id) => id !== optionId)
            : [...existing, optionId]
          : [optionId];
      return {
        ...current,
        answers: {
          ...current.answers,
          [question.id]: { selectedOptionIds: next },
        },
      };
    });
  };
  const setTextResponse = (value: string) => {
    setSaveFailed(false);
    autosync.update((current) => ({
      ...current,
      answers: {
        ...current.answers,
        [question.id]: { selectedOptionIds: [], textResponse: value },
      },
    }));
  };
  const goTo = (index: number) => {
    const target = Math.max(0, Math.min(index, attempt.questions.length - 1));
    if (target !== currentIndex) {
      directionRef.current = Math.sign(target - currentIndex);
    }
    autosync.update({
      currentQuestionId: attempt.questions[target]?.id ?? question.id,
    });
  };
  // The question that leaves is removed once it has slid out, and the
  // focus with it when it was on one of its options, which dropped the
  // learner back to the top of the page. The new question's heading takes
  // it instead, and a screen reader says which question this is. Focus
  // elsewhere (the footer's buttons, the progress rail) stays where it is.
  const goToByKey = (index: number) => {
    const target = Math.max(0, Math.min(index, attempt.questions.length - 1));
    const focused = document.activeElement;
    if (
      target !== currentIndex &&
      (!focused ||
        focused === document.body ||
        questionAreaRef.current?.contains(focused))
    ) {
      headingFocusPendingRef.current = true;
    }
    goTo(target);
  };
  // An answer over its maximum is not being saved; the learner is told so
  // here, and its meter shows which one and by how much.
  const answerHeldBack =
    Object.keys(withoutOverLimitAnswers(attempt, autosync.value).answers)
      .length < Object.keys(autosync.value.answers).length;
  const handleSubmit = async (allowIncomplete: boolean) => {
    if (!attemptId || submit.isPending || isSubmitting) return;
    // A plain submit with something missing is refused by the server; only
    // "Submit anyway" hands in an incomplete quiz.
    if (!complete && !allowIncomplete) return;
    // An answer over its maximum or with unsafe content is not saved, so
    // handing in now would grade an older answer, or none, in its place.
    // The dialog does not offer it; this keeps any other way in shut too.
    const mustChange = incomplete.find((item) => item.mustChange);
    if (mustChange) {
      goTo(mustChange.index);
      return;
    }
    setIsSubmitting(true);
    setSaveFailed(false);
    try {
      const saving = autosync.flush();
      // A save cut off by the internet going waits for its return.
      await awaitFlushUntilSettledOrOffline(() => saving);
      if (await handInFromDevice(attemptId, autosync.value, allowIncomplete))
        return;
      try {
        await saving;
        // A submit sent offline is held, and later goes out together with a
        // save of anything changed meanwhile. So it waits here instead.
        if (!onlineManager.isOnline() && isAutosyncSaved()) {
          await backOnline();
          await autosync.flush();
        }
      } catch (error) {
        const code = getApiError(error).code;
        if (code === "ATTEMPT_NOT_ACTIVE" || code === "ATTEMPT_EXPIRED") {
          // Closed meanwhile (handed in from another tab): reading it again
          // shows its result, not a "couldn't save".
          void attemptQuery.refetch();
          return;
        }
        // Handing in now would grade what was saved last. The draft stays,
        // so the learner can try again.
        setSaveFailed(true);
        return;
      }
      // Offline, `flush` returns without saving: nothing is handed in.
      if (!isAutosyncSaved()) {
        setSaveFailed(true);
        return;
      }
      const next = await submit.mutateAsync({ attemptId, allowIncomplete });
      setResult(next);
      autosync.discard();
      if (next.passed && onPassed) {
        onPassed(next);
      }
    } catch (error) {
      // No answer: a quiz on this device is handed in from here instead.
      if (isNetworkFailure(error)) {
        await testConnection();
        const isDone = await handInFromDevice(
          attemptId,
          autosync.value,
          allowIncomplete,
        ).catch(() => false);
        if (isDone) return;
      }
      /* Autosync keeps the draft for retry. */
      // A written answer too short or too long: go to it. The notice below
      // says what to change.
      const refusedQuestionId = firstRefusedQuestionId(error);
      const refusedIndex = attempt.questions.findIndex(
        (item) => item.id === refusedQuestionId,
      );
      if (refusedIndex >= 0) goTo(refusedIndex);
      // If the attempt was removed meanwhile, this is what finds out.
      void attemptQuery.refetch();
    } finally {
      setIsSubmitting(false);
    }
  };

  // Always opens the dialog: with something missing it says what and
  // offers "Submit anyway".
  const requestSubmit = () => {
    if (timeExpired || isSubmitting || submit.isPending) return;
    setShowSubmitConfirmation(true);
  };

  return (
    <QuizStage
      label={`${resolvedQuizTitle}, question ${currentIndex + 1} of ${attempt.questions.length}`}
    >
      <QuizStageBar
        onBackToVideo={onBackToVideo}
        context={lessonBadge ?? resolvedQuizTitle}
        // Said once. It used to sit in two badges side by side.
        detail={`Attempt ${attempt.attemptNumber}${maxAttempts > 1 ? ` of ${maxAttempts}` : ""}`}
      >
        {/* A quiz without a time limit shows no clock: a pill that only
            ever said "No time limit" was not telling the learner anything
            they could act on. */}
        {expiresAtMs === null ? null : (
          <QuizCountdownChip
            clock={quizClock}
            expiresAtMs={expiresAtMs}
            clockOffsetMs={clockOffsetMs}
          />
        )}
        {/* Always there, and only its words change: a screen reader may
            not announce a live region that appears together with its text.
            Empty, it takes no room in the bar. */}
        <p role="status" className="text-xs text-(--danger) empty:sr-only">
          {answerHeldBack ? "An answer needs changing." : ""}
        </p>
        <QuizStatusChip
          tone={answersUnsaved ? "caution" : "neutral"}
          icon={
            answersUnsaved ? (
              <WarningCircle size={14} weight="bold" aria-hidden="true" />
            ) : (
              <CheckCircle
                size={14}
                weight="fill"
                aria-hidden="true"
                className="text-(--quiz-positive)"
              />
            )
          }
        >
          <span className="max-w-32 sm:max-w-56 [&>p]:truncate">
            {isSavedHere ? (
              <p role="status">Saved on this device</p>
            ) : (
              <AutosaveStatus status={autosync.status} />
            )}
          </span>
        </QuizStatusChip>
      </QuizStageBar>

      <QuizProgressRail
        states={railStates}
        answeredCount={answeredQuestionCount(attempt, autosync.value)}
        currentIndex={currentIndex}
        onSelect={goTo}
        disabled={timeExpired}
      />
      {answersCarried || toFixCount > 0 ? (
        <p
          className={`${QUIZ_GUTTER} flex flex-col-reverse gap-0.5 pt-2 text-[0.8125rem] text-(--muted) min-[480px]:flex-row min-[480px]:justify-between min-[480px]:gap-3`}
        >
          {answersCarried ? (
            <span>
              Your last answers are filled in.
              <span className="max-[479px]:hidden">
                {" "}
                Change what you want, then submit.
              </span>
            </span>
          ) : null}
          {toFixCount > 0 ? (
            <b className="font-bold text-(--text-secondary)">
              {toFixCount} to look at again
            </b>
          ) : null}
        </p>
      ) : null}

      <QuizStageBody className="pt-4 pb-5 sm:pt-7 sm:pb-7">
        {/* Clipped at the sides, with room for the options' focus ring, so
            a question sliding in never widens the page. */}
        <div
          ref={questionAreaRef}
          className="relative -mx-2 overflow-x-clip px-2"
        >
          <AnimatePresence
            mode="popLayout"
            initial={false}
            custom={directionRef.current}
          >
            <motion.div
              key={question.id}
              custom={directionRef.current}
              variants={QUESTION_SLIDE}
              initial="enter"
              animate="shown"
              exit="leave"
            >
              <QuizQuestionView
                question={question}
                index={currentIndex}
                total={attempt.questions.length}
                selectedOptionIds={selected}
                textResponse={
                  autosync.value.answers[question.id]?.textResponse ?? ""
                }
                disabled={timeExpired}
                aiScoresWritten={attempt.writtenScoredByAi === true}
                onToggleOption={setSelected}
                onTextChange={setTextResponse}
                headingRef={takeHeadingFocus}
                wrongLastTime={wrongLastTime.has(question.id)}
                lastAnswer={lastTry?.answers[question.id]}
              />
            </motion.div>
          </AnimatePresence>
        </div>

        {/* Held to the bottom of the stage, so the buttons stay where they
            are from one question to the next whatever its length. */}
        <div className="mt-auto grid gap-3 pt-7 sm:pt-9">
          {restartedForUpdate ? (
            <QuizNotice
              tone="caution"
              icon={
                <WarningCircle size={17} weight="bold" aria-hidden="true" />
              }
            >
              This quiz was updated, so it has restarted with the latest
              questions. It does not count as an extra attempt.
            </QuizNotice>
          ) : null}
          {timeExpired ? (
            <QuizNotice
              tone="negative"
              icon={
                <WarningCircle size={17} weight="bold" aria-hidden="true" />
              }
            >
              Time is up. This attempt can no longer be changed, and the answers
              saved so far are being submitted.
            </QuizNotice>
          ) : null}
          {saveFailed ? (
            <QuizNotice
              tone="negative"
              role="alert"
              icon={
                <WarningCircle size={17} weight="bold" aria-hidden="true" />
              }
            >
              We couldn&apos;t save your answers. Check your connection and try
              again.
            </QuizNotice>
          ) : null}
          {submit.error ? (
            <QuizNotice
              tone="negative"
              role="alert"
              icon={
                <WarningCircle size={17} weight="bold" aria-hidden="true" />
              }
            >
              {learnerQuizError(submit.error)}
            </QuizNotice>
          ) : null}
          <QuizAttemptFooter
            currentIndex={currentIndex}
            total={attempt.questions.length}
            answeredCount={answeredQuestionCount(attempt, autosync.value)}
            firstIncomplete={incomplete[0] ?? null}
            nextToFix={nextToFix}
            locked={timeExpired}
            submitting={submit.isPending || isSubmitting}
            onGoTo={goTo}
            onSubmit={requestSubmit}
          />
        </div>
      </QuizStageBody>

      <QuizAttemptKeys
        optionCount={question.options.length}
        isLast={currentIndex === attempt.questions.length - 1}
        disabled={timeExpired || showSubmitConfirmation || isSubmitting}
        onPick={(optionIndex) => {
          const option = question.options[optionIndex];
          if (option) setSelected(option.id);
        }}
        onNext={() => goToByKey(currentIndex + 1)}
        onPrevious={() => goToByKey(currentIndex - 1)}
        onSubmit={requestSubmit}
      />

      {showSubmitConfirmation ? (
        <QuizSubmitDialog
          answeredCount={answeredQuestionCount(attempt, autosync.value)}
          total={attempt.questions.length}
          incomplete={incomplete}
          unchangedSinceLastTry={unchangedSinceLastTry}
          onCancel={() => setShowSubmitConfirmation(false)}
          onConfirm={(allowIncomplete) => {
            setShowSubmitConfirmation(false);
            void handleSubmit(allowIncomplete);
          }}
          onGoTo={(index) => {
            setShowSubmitConfirmation(false);
            if (index === currentIndex) {
              // Nothing remounts, so the pending flag would wait for the
              // next question opened by mouse and take the focus there.
              currentHeadingRef.current?.focus({ preventScroll: true });
              return;
            }
            headingFocusPendingRef.current = true;
            goTo(index);
          }}
        />
      ) : null}
    </QuizStage>
  );
}
