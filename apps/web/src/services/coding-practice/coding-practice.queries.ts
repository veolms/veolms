import { useQuery, type QueryClient } from "@tanstack/react-query";
import { getApiError, isFinalRefusal } from "../../lib/api-error";
import { codingKeys } from "./coding-practice.keys";
import { codingPracticeService } from "./coding-practice.service";

/** A 4xx answer will not change on a retry (no access, no exercise). */
function retryUnlessRefused(count: number, error: unknown) {
  const status = getApiError(error).status;
  return count < 2 && !(status >= 400 && status < 500);
}

/** The course editor's Practice panel: the course's exercises. */
export function useCourseCodingExercises(
  courseId: string | null | undefined,
  options?: { enabled?: boolean },
) {
  return useQuery({
    queryKey: codingKeys.courseExercises(courseId ?? "none"),
    queryFn: () => codingPracticeService.listCourseExercises(courseId!),
    enabled: Boolean(courseId) && (options?.enabled ?? true),
    staleTime: 30_000,
  });
}

export function useCodingExercise(exerciseId: string | null | undefined) {
  return useQuery({
    queryKey: codingKeys.exercise(exerciseId ?? "none"),
    queryFn: () => codingPracticeService.getExercise(exerciseId!),
    enabled: Boolean(exerciseId),
    staleTime: 30_000,
  });
}

/** The course's practice list in the lessons playlist. */
export function useCoursePractice(
  courseId: string | null | undefined,
  options?: { enabled?: boolean },
) {
  return useQuery({
    queryKey: codingKeys.coursePractice(courseId ?? "none"),
    queryFn: () => codingPracticeService.listCoursePractice(courseId!),
    enabled: Boolean(courseId) && (options?.enabled ?? true),
    staleTime: 60_000,
    retry: retryUnlessRefused,
  });
}

/** A lecture's practice under its video (empty for most lectures). */
export function useLecturePractice(
  courseId: string | null | undefined,
  lessonId: string | null | undefined,
  options?: { enabled?: boolean },
) {
  return useQuery({
    queryKey: codingKeys.lecturePractice(
      courseId ?? "none",
      lessonId ?? "none",
    ),
    queryFn: () =>
      codingPracticeService.listLecturePractice(courseId!, lessonId!),
    enabled: Boolean(courseId && lessonId) && (options?.enabled ?? true),
    staleTime: 60_000,
    retry: retryUnlessRefused,
  });
}

const PRACTICE_STALE_MS = 60_000;

/** One practice exercise for the learner. */
export function useCodingPractice(
  assignmentId: string | null | undefined,
  options: { preview?: boolean } = {},
) {
  const preview = options.preview === true;
  return useQuery({
    queryKey: codingKeys.practice(assignmentId ?? "none", preview),
    queryFn: () => codingPracticeService.getPractice(assignmentId!, preview),
    enabled: Boolean(assignmentId),
    // A preview is of a draft that is still being edited: always fresh.
    staleTime: preview ? 0 : PRACTICE_STALE_MS,
    retry: retryUnlessRefused,
  });
}

/**
 * Fetches a practice exercise ahead of its screen (when the lecture shows
 * it has practice, or the moment it is opened, alongside the screen's own
 * code), so the screen opens on it. Nothing when it is already fresh.
 */
export function prefetchCodingPractice(
  queryClient: QueryClient,
  assignmentId: string,
): void {
  void queryClient.prefetchQuery({
    queryKey: codingKeys.practice(assignmentId),
    queryFn: () => codingPracticeService.getPractice(assignmentId),
    staleTime: PRACTICE_STALE_MS,
  });
}

/** How often a submit still being checked is looked at, when no stream says so. */
const CHECK_POLL_MS = 10_000;
/** After this long, a check is looked at only once a minute. */
const CHECK_FAST_POLL_FOR_MS = 2 * 60_000;
const CHECK_SLOW_POLL_MS = 60_000;

/** How often a watched check is read: fast at first, then once a minute. */
function checkPollInterval(pollSince: number | null | undefined) {
  return !pollSince
    ? false
    : Date.now() - pollSince < CHECK_FAST_POLL_FOR_MS
      ? CHECK_POLL_MS
      : CHECK_SLOW_POLL_MS;
}

/**
 * One submit of mine, read by the attempt id it was sent with: how a watched
 * check ends, even when newer submits have pushed it out of the history list.
 * A 404 means the submit is gone, so the watcher stops.
 */
export function useCodingAttempt(
  assignmentId: string | null | undefined,
  attemptId: string | null | undefined,
  options?: { pollSince?: number | null },
) {
  const pollSince = options?.pollSince;
  return useQuery({
    queryKey: codingKeys.attempt(assignmentId ?? "none", attemptId ?? "none"),
    queryFn: () => codingPracticeService.getAttempt(assignmentId!, attemptId!),
    enabled: Boolean(assignmentId && attemptId),
    staleTime: 0,
    retry: (count, error) =>
      count < 2 && !isFinalRefusal(getApiError(error).status),
    refetchIntervalInBackground: true,
    // A final refusal (gone, no access) will not change by asking again; a
    // signed-out session or "too many requests" will, so those go on.
    refetchInterval: (query) =>
      query.state.error && isFinalRefusal(getApiError(query.state.error).status)
        ? false
        : checkPollInterval(pollSince),
  });
}

export function useCodingSubmissions(
  assignmentId: string | null | undefined,
  /**
   * `pollSince`: a check began being watched at this time (ms since 1970);
   * read again every 10 s, then every minute, until it is left out.
   */
  options?: { enabled?: boolean; pollSince?: number | null },
) {
  const pollSince = options?.pollSince;
  return useQuery({
    queryKey: codingKeys.submissions(assignmentId ?? "none"),
    queryFn: () => codingPracticeService.listSubmissions(assignmentId!),
    enabled: Boolean(assignmentId) && (options?.enabled ?? true),
    staleTime: 15_000,
    // A check can end while the tab is in the background.
    refetchIntervalInBackground: true,
    refetchInterval: () => checkPollInterval(pollSince),
  });
}

export function useCodingAnalytics(assignmentId: string | null | undefined) {
  return useQuery({
    queryKey: codingKeys.analytics(assignmentId ?? "none"),
    queryFn: () => codingPracticeService.getAnalytics(assignmentId!),
    enabled: Boolean(assignmentId),
    staleTime: 30_000,
  });
}

export function useLearnerCodingSubmissions(
  assignmentId: string | null | undefined,
  studentId: string | null | undefined,
) {
  return useQuery({
    queryKey: codingKeys.learnerSubmissions(
      assignmentId ?? "none",
      studentId ?? "none",
    ),
    queryFn: () =>
      codingPracticeService.getLearnerSubmissions(assignmentId!, studentId!),
    enabled: Boolean(assignmentId && studentId),
    staleTime: 30_000,
  });
}

/** The learner's practice at a glance: one course, or all (null). */
export function usePracticeStats(
  courseId: string | null,
  options?: { enabled?: boolean },
) {
  return useQuery({
    queryKey: codingKeys.stats(courseId),
    queryFn: () => codingPracticeService.getStats(courseId),
    enabled: options?.enabled ?? true,
    staleTime: 30_000,
    retry: retryUnlessRefused,
  });
}

/** The learner's courses that have practice (the Progress page lists them). */
export function usePracticeCourses(options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: codingKeys.practiceCourses(),
    queryFn: () => codingPracticeService.listPracticeCourses(),
    enabled: options?.enabled ?? true,
    staleTime: 30_000,
    retry: retryUnlessRefused,
  });
}
