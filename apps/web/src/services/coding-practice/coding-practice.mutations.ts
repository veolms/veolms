import { useCallback, useEffect, useRef, useState } from "react";
import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import type {
  CodingAiStreamEvent,
  CodingExercise,
  GenerateCodingExerciseRequest,
  ReviseCodingExerciseRequest,
  CodingLesson,
  LecturePracticeResponse,
  CreateCodingExerciseRequest,
  PublishCodingExerciseRequest,
  RestoreCodingExerciseRequest,
  SubmitCodingRequest,
  UpdateCodingAssignmentPlacementRequest,
  UpdateCodingExerciseRequest,
} from "@veolms/contracts";
import {
  openSubmitScreens,
  readPendingSubmit,
  sameSubmit,
  writePendingSubmit,
} from "../../coding-practice/learner/deviceStore";
import { hintIsOpen } from "../../coding-practice/learner/hints";
import { getApiError } from "../../lib/api-error";
import { useCurrentUser } from "../auth";
import { lessonNotesKeys } from "../lesson-notes";
import { challengeKeys } from "../coding-challenge";
import { codingKeys } from "./coding-practice.keys";
import { serverChecksLab } from "./coding-practice.kinds";
import { codingPracticeService } from "./coding-practice.service";
import { isRefusedForGood, submitKeyOf } from "./keptSubmits";

const courseListPrefix = [...codingKeys.all, "course-exercises"] as const;

export function useCreateCodingExercise(courseId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: CreateCodingExerciseRequest) =>
      codingPracticeService.createExercise(courseId, payload),
    onSuccess: (data) => {
      qc.setQueryData(codingKeys.exercise(data.id), data);
      void qc.invalidateQueries({
        queryKey: codingKeys.courseExercises(courseId),
      });
    },
  });
}

/** Autosave: the saved exercise goes straight into the cache. */
export function useUpdateCodingExercise() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      exerciseId,
      payload,
    }: {
      exerciseId: string;
      payload: UpdateCodingExerciseRequest;
    }) => codingPracticeService.updateExercise(exerciseId, payload),
    onSuccess: (data) => {
      qc.setQueryData(codingKeys.exercise(data.id), data);
      void qc.invalidateQueries({ queryKey: courseListPrefix });
    },
  });
}

export function usePublishCodingExercise() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      exerciseId,
      payload,
    }: {
      exerciseId: string;
      payload: PublishCodingExerciseRequest;
    }) => codingPracticeService.publishExercise(exerciseId, payload),
    onSuccess: (data) => {
      qc.setQueryData(codingKeys.exercise(data.id), data);
      // Lectures that held it as a draft now show it to learners.
      void qc.invalidateQueries({ queryKey: courseListPrefix });
      void qc.invalidateQueries({
        queryKey: [...codingKeys.all, "lecture-practice"],
      });
      void qc.invalidateQueries({
        queryKey: [...codingKeys.all, "course-practice"],
      });
    },
  });
}

/** "Show in the lesson's lab list": a note-only lab becomes a normal one, or back. */
export function useUpdateCodingAssignmentPlacement() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      assignmentId,
      payload,
    }: {
      assignmentId: string;
      payload: UpdateCodingAssignmentPlacementRequest;
    }) => codingPracticeService.updatePlacement(assignmentId, payload),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: courseListPrefix });
      void qc.invalidateQueries({
        queryKey: [...codingKeys.all, "exercise"],
      });
      void qc.invalidateQueries({
        queryKey: [...codingKeys.all, "lecture-practice"],
      });
      void qc.invalidateQueries({
        queryKey: [...codingKeys.all, "course-practice"],
      });
    },
  });
}

export function useDeleteCodingExercise() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (exerciseId: string) =>
      codingPracticeService.deleteExercise(exerciseId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: courseListPrefix });
      void qc.invalidateQueries({
        queryKey: [...codingKeys.all, "lecture-practice"],
      });
      void qc.invalidateQueries({
        queryKey: [...codingKeys.all, "course-practice"],
      });
      // Notes that hold the lab now say it is gone, and count it no more.
      void qc.invalidateQueries({ queryKey: lessonNotesKeys.allLinks() });
    },
  });
}

export function useRestoreCodingExercise() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      exerciseId,
      payload,
    }: {
      exerciseId: string;
      payload: RestoreCodingExerciseRequest;
    }) => codingPracticeService.restoreExercise(exerciseId, payload),
    onSuccess: (_data, vars) => {
      void qc.invalidateQueries({
        queryKey: codingKeys.exercise(vars.exerciseId),
      });
      void qc.invalidateQueries({ queryKey: courseListPrefix });
      void qc.invalidateQueries({
        queryKey: [...codingKeys.all, "lecture-practice"],
      });
      void qc.invalidateQueries({
        queryKey: [...codingKeys.all, "course-practice"],
      });
    },
  });
}

/** What changes for the learner once a submit has an answer. */
function refreshAfterAnswer(qc: QueryClient, lesson: CodingLesson) {
  void qc.invalidateQueries({ queryKey: challengeKeys.all });
  void qc.invalidateQueries({ queryKey: [...codingKeys.all, "stats"] });
  void qc.invalidateQueries({ queryKey: codingKeys.practiceCourses() });
  void qc.invalidateQueries({
    queryKey: codingKeys.submissions(lesson.assignment.id),
  });
  // The same exercise may be listed in the course and under lectures.
  void qc.invalidateQueries({
    queryKey: codingKeys.coursePractice(lesson.assignment.courseId),
  });
  void qc.invalidateQueries({
    queryKey: [...codingKeys.all, "lecture-practice"],
  });
}

/** Whether this answer opens a hint: the server sends its text only then. */
const opensHint = (
  { exercise, state: before }: CodingLesson,
  now: CodingLesson["state"],
) =>
  exercise.hints.some(
    (hint) => !hintIsOpen(hint, before) && hintIsOpen(hint, now),
  );

async function refreshHints(qc: QueryClient, lesson: CodingLesson) {
  const { hints } = await codingPracticeService.getHints(lesson.assignment.id);
  qc.setQueryData<CodingLesson>(
    codingKeys.practice(lesson.assignment.id),
    (current) =>
      current && { ...current, exercise: { ...current.exercise, hints } },
  );
}

/** Asks for the hints again, for one whose text has not arrived. */
export function useCodingHints(lesson: CodingLesson) {
  const qc = useQueryClient();
  return useMutation({
    // Offline it fails at once, with a way to try again.
    networkMode: "always",
    mutationFn: () => refreshHints(qc, lesson),
  });
}

/** Records a submit; the learner's state goes into the practice cache. */
export function useSubmitCoding(lesson: CodingLesson | undefined) {
  const qc = useQueryClient();
  const userId = useCurrentUser().data?.id;
  return useMutation({
    mutationKey: submitKeyOf(lesson?.assignment.id ?? ""),
    meta: { userId },
    mutationFn: (payload: SubmitCodingRequest) =>
      codingPracticeService.submit(lesson!.assignment.id, payload),
    // The list shows the new status at once. For a node or function lab
    // "done" comes only with the server's answer, never from the run on this
    // device; other labs are shown from the run, as before.
    onMutate: (payload) => {
      if (!lesson) return;
      const passed =
        !serverChecksLab(lesson.exercise.kind) &&
        payload.results.every((result) => result.passed);
      qc.setQueryData<LecturePracticeResponse["items"]>(
        codingKeys.coursePractice(lesson.assignment.courseId),
        (items) =>
          items?.map((item) =>
            item.assignmentId === lesson.assignment.id
              ? {
                  ...item,
                  status: item.status === "done" || passed ? "done" : "started",
                }
              : item,
          ),
      );
    },
    onSuccess: (data, payload) => {
      if (!lesson) return;
      forgetPendingSubmit(userId, lesson.assignment.id, payload);
      qc.setQueryData<CodingLesson>(
        codingKeys.practice(lesson.assignment.id),
        (current) => (current ? { ...current, state: data.state } : current),
      );
      // Lost, it is asked for again when the hint is opened.
      if (opensHint(lesson, data.state))
        refreshHints(qc, lesson).catch(() => {});
      refreshAfterAnswer(qc, lesson);
    },
    // A final refusal will not change on a retry; a timeout, a signed-out
    // session or "too many requests" keep the submit for later.
    onError: (error, payload) => {
      const refused = getApiError(error);
      const { status, code } = refused;
      // An API from before attempt ids refuses the id: the submit stays, and
      // goes out without it (by the screen, or on the next visit).
      const unknownId =
        status === 400 &&
        code === "REQUEST_VALIDATION_FAILED" &&
        Boolean(payload.attemptId);
      // With its question no longer on screen nobody would hear of it: the
      // answer stays for `sendKeptSubmits`, which tells the learner.
      const seen = lesson && openSubmitScreens.has(lesson.assignment.id);
      if (seen && isRefusedForGood(refused) && !unknownId)
        forgetPendingSubmit(userId, lesson.assignment.id, payload);
    },
  });
}

/**
 * The submit kept on the device is dropped once the server has answered it.
 * Done here, not only in the submit screen, because the answer can arrive
 * after the screen is gone; only the answered submit is dropped, not a newer one.
 */
function forgetPendingSubmit(
  userId: string | undefined,
  assignmentId: string,
  answered: SubmitCodingRequest,
) {
  const saved = readPendingSubmit(userId, assignmentId);
  if (saved && sameSubmit(saved, answered))
    writePendingSubmit(userId, assignmentId, null);
}

/**
 * A node or function lab's check finished after its submit was answered
 * (found by polling): the learner's state and the lists are read again.
 */
export function useRefreshAfterCodingCheck(lesson: CodingLesson) {
  const qc = useQueryClient();
  return useCallback(() => {
    void qc.invalidateQueries({
      queryKey: codingKeys.practice(lesson.assignment.id),
    });
    refreshAfterAnswer(qc, lesson);
  }, [qc, lesson]);
}

/**
 * Opening the solution is an action (the server records it), so it is a
 * mutation; what it returns is kept in the cache too, so the solution stays
 * shown when the learner switches tabs and comes back.
 */
export function useCodingSolution(lesson: CodingLesson | undefined) {
  const qc = useQueryClient();
  const preview = lesson?.preview === true;
  const key = codingKeys.solution(lesson?.assignment.id ?? "", preview);
  const shown = useQuery({
    queryKey: key,
    queryFn: () =>
      codingPracticeService.getSolution(lesson!.assignment.id, preview),
    enabled: false,
    staleTime: Infinity,
    gcTime: 30 * 60_000,
  });
  const reveal = useMutation({
    mutationFn: () =>
      codingPracticeService.getSolution(lesson!.assignment.id, preview),
    onSuccess: (data) => {
      if (!lesson) return;
      qc.setQueryData(key, data);
      qc.setQueryData<CodingLesson>(
        codingKeys.practice(lesson.assignment.id, preview),
        (current) => (current ? { ...current, state: data.state } : current),
      );
    },
  });
  return {
    data: shown.data ?? reveal.data,
    mutate: () => reveal.mutate(),
    isPending: reveal.isPending,
    error: reveal.error,
  };
}

export interface CodingAiProgress {
  stage: "context" | "writing" | "checking" | "saving";
  message: string;
  chars: number;
}

/**
 * Runs an AI writing request (a new question, or a change to one) while
 * showing its progress; Cancel stops it, and the AI call with it. The
 * finished question goes into the editor's cache.
 */
export function useCodingAiWriter(courseId: string) {
  const qc = useQueryClient();
  const [progress, setProgress] = useState<CodingAiProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<string | null>(null);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => () => controller.current?.abort(), []);

  const run = useCallback(
    async (
      start: (
        onEvent: (event: CodingAiStreamEvent) => void,
        signal: AbortSignal,
      ) => Promise<CodingAiStreamEvent | null>,
    ): Promise<CodingExercise | null> => {
      controller.current?.abort();
      const abort = new AbortController();
      controller.current = abort;
      setError(null);
      setSummary(null);
      setProgress({ stage: "context", message: "Starting…", chars: 0 });
      try {
        const last = await start((event) => {
          if (event.type === "progress")
            setProgress((current) => ({
              stage: event.stage,
              message: event.message,
              chars: event.chars ?? current?.chars ?? 0,
            }));
        }, abort.signal);
        if (abort.signal.aborted) return null;
        if (!last || last.type === "progress") {
          setError("The connection closed before the AI finished. Try again.");
          return null;
        }
        if (last.type === "error") {
          setError(last.message);
          return null;
        }
        qc.setQueryData(codingKeys.exercise(last.exercise.id), last.exercise);
        void qc.invalidateQueries({
          queryKey: codingKeys.courseExercises(courseId),
        });
        setSummary(last.summary);
        return last.exercise;
      } catch (caught) {
        if (abort.signal.aborted) return null;
        setError(getApiError(caught).message);
        return null;
      } finally {
        if (controller.current === abort) {
          controller.current = null;
          setProgress(null);
        }
      }
    },
    [courseId, qc],
  );

  const generate = useCallback(
    (payload: GenerateCodingExerciseRequest) =>
      run((onEvent, signal) =>
        codingPracticeService.generateWithAi(
          courseId,
          payload,
          onEvent,
          signal,
        ),
      ),
    [courseId, run],
  );
  const revise = useCallback(
    (exerciseId: string, payload: ReviseCodingExerciseRequest) =>
      run((onEvent, signal) =>
        codingPracticeService.reviseWithAi(
          exerciseId,
          payload,
          onEvent,
          signal,
        ),
      ),
    [run],
  );
  const cancel = useCallback(() => {
    controller.current?.abort();
    controller.current = null;
    setProgress(null);
  }, []);

  return {
    generate,
    revise,
    cancel,
    running: progress !== null,
    progress,
    error,
    summary,
    clear: () => {
      setError(null);
      setSummary(null);
    },
  };
}
