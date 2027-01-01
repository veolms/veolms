import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
} from "@tanstack/react-query";
import type { ApiError } from "../../lib/api-error";
import { OFFLINE_FALLBACK_META } from "../../lib/offline-data";
import {
  getQuizAttempt,
  isOnThisDevice,
  listMyQuizzes,
} from "./on-this-device";
import { quizKeys } from "./quizzes.keys";
import { quizzesService, type StaffQuizParams } from "./quizzes.service";
export function useMyQuizzes(options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: quizKeys.mine(),
    queryFn: quizzesService.listMine,
    enabled: options?.enabled ?? true,
    staleTime: 30_000,
  });
}
export function useQuiz(
  id: string | null | undefined,
  options?: {
    /** False only reads a quiz the builder already loaded (no request). */
    enabled?: boolean;
  },
) {
  return useQuery({
    queryKey: id ? quizKeys.detail(id) : [...quizKeys.all, "detail", null],
    queryFn: () => quizzesService.get(id!),
    enabled: Boolean(id) && (options?.enabled ?? true),
    staleTime: 30_000,
  });
}
export function useMyQuizAssignments(options?: { enabled?: boolean }) {
  return useQuery<
    {
      assignments: Awaited<
        ReturnType<typeof quizzesService.listMineAssignments>
      >["assignments"];
    },
    ApiError
  >({
    queryKey: quizKeys.mineAssignments(),
    queryFn: listMyQuizzes,
    meta: OFFLINE_FALLBACK_META,
    enabled: options?.enabled ?? true,
    staleTime: 15_000,
  });
}
export function useQuizAttempt(id: string | null | undefined) {
  return useQuery({
    queryKey: id ? quizKeys.attempt(id) : [...quizKeys.all, "attempt", null],
    queryFn: () => getQuizAttempt(id!),
    enabled: Boolean(id),
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
}
/** Whether this try is kept on this device (kept-quizzes.ts). */
export function useIsQuizOnDevice(attemptId: string | null) {
  const { data } = useQuery({
    queryKey: [...quizKeys.all, "on-device", attemptId],
    queryFn: () => isOnThisDevice(attemptId!),
    enabled: Boolean(attemptId),
    staleTime: 0,
  });
  return data ?? false;
}
export function useQuizResult(id: string | null | undefined) {
  return useQuery({
    queryKey: id ? quizKeys.result(id) : [...quizKeys.all, "result", null],
    queryFn: () => quizzesService.getResult(id!),
    enabled: Boolean(id),
    staleTime: 60_000,
    // The AI is still scoring the written answers: ask again shortly.
    refetchInterval: (query) =>
      query.state.data?.beingChecked ? 3_000 : false,
  });
}
export function useCourseQuizPricing(courseId: string | null | undefined) {
  return useQuery({
    queryKey: quizKeys.coursePricing(courseId ?? ""),
    queryFn: () => quizzesService.getCoursePricing(courseId!),
    enabled: Boolean(courseId),
    staleTime: 15_000,
  });
}
export function useCourseQuizAssignments(
  courseId: string | null | undefined,
  options?: {
    enabled?: boolean;
    /** Ask again on coming back to the tab (a quiz deleted in another). */
    refetchOnWindowFocus?: boolean;
  },
) {
  return useQuery({
    queryKey: courseId
      ? quizKeys.courseAssignments(courseId)
      : [...quizKeys.assignments(), "course", null],
    queryFn: () => quizzesService.listCourseAssignments(courseId!),
    enabled: Boolean(courseId) && (options?.enabled ?? true),
    staleTime: 15_000,
    refetchOnWindowFocus: options?.refetchOnWindowFocus ? "always" : false,
  });
}
export function useQuizHistory(options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: quizKeys.history(),
    queryFn: quizzesService.history,
    enabled: options?.enabled ?? true,
    staleTime: 15_000,
  });
}
export function useQuizAnalytics(assignmentId: string | null | undefined) {
  return useQuery({
    queryKey: assignmentId
      ? quizKeys.analytics(assignmentId)
      : [...quizKeys.all, "analytics", null],
    queryFn: () => quizzesService.assignmentAnalytics(assignmentId!),
    enabled: Boolean(assignmentId),
    staleTime: 15_000,
  });
}
export function useCourseQuizAnalytics(courseId: string | null | undefined) {
  return useQuery({
    queryKey: courseId
      ? quizKeys.courseAnalytics(courseId)
      : [...quizKeys.all, "course-analytics", null],
    queryFn: () => quizzesService.courseAnalytics(courseId!),
    enabled: Boolean(courseId),
    staleTime: 15_000,
  });
}
/**
 * One student's attempt on an assignment, for the people who manage the
 * course. `attemptId` null reads the newest attempt.
 */
export function useQuizSubmission(
  assignmentId: string | null | undefined,
  studentId: string | null | undefined,
  attemptId: string | null = null,
) {
  return useQuery({
    queryKey:
      assignmentId && studentId
        ? quizKeys.submission(assignmentId, studentId, attemptId)
        : [...quizKeys.all, "submission", null],
    queryFn: () =>
      quizzesService.submission(
        assignmentId!,
        studentId!,
        attemptId ?? undefined,
      ),
    enabled: Boolean(assignmentId && studentId),
    // Switching between a student's attempts keeps the one on screen until
    // the next arrives. A different student is a new panel, with no previous.
    placeholderData: keepPreviousData,
    staleTime: 15_000,
  });
}
export function useStudentQuizReport(studentId: string | null | undefined) {
  return useQuery({
    queryKey: studentId
      ? quizKeys.studentReport(studentId)
      : [...quizKeys.all, "student-report", null],
    queryFn: () => quizzesService.studentReport(studentId!),
    enabled: Boolean(studentId),
    staleTime: 15_000,
  });
}

export function useQuizPricingPreview(
  courseId: string | null | undefined,
  assignmentId: string | null | undefined,
  options?: { enabled?: boolean },
) {
  return useQuery({
    queryKey:
      courseId && assignmentId
        ? quizKeys.pricingPreview(courseId, assignmentId)
        : [...quizKeys.assignments(), "pricing-preview", null, null],
    queryFn: () => quizzesService.getPricingPreview(courseId!, assignmentId!),
    enabled: Boolean(courseId && assignmentId) && (options?.enabled ?? true),
    staleTime: 15_000,
  });
}

/** The staff Quizzes list, a page at a time. */
export function useStaffQuizzes(filters: StaffQuizParams) {
  return useInfiniteQuery({
    queryKey: quizKeys.staff(filters),
    queryFn: ({ pageParam }) =>
      quizzesService.listStaff({ ...filters, offset: pageParam }),
    initialPageParam: 0,
    getNextPageParam: (page) => page.nextOffset ?? undefined,
    placeholderData: keepPreviousData,
    staleTime: 15_000,
    // Quizzes are edited elsewhere: coming back reads them again.
    refetchOnMount: "always",
  });
}

/** One quiz of that list, whatever the filters show: the open one. */
export function useStaffQuiz(quizId: string | null) {
  return useQuery({
    queryKey: quizKeys.staff({ quizId }),
    queryFn: () => quizzesService.listStaff({ quizId: quizId! }),
    enabled: Boolean(quizId),
    // The open quiz is read again each time one is opened.
    staleTime: 0,
  });
}
