export const quizKeys = {
  all: ["quizzes"] as const,
  mine: () => [...quizKeys.all, "mine"] as const,
  /** The staff Quizzes page's list; one quiz of it under `{ quizId }`. */
  staff: (filters?: object) =>
    [...quizKeys.all, "staff", ...(filters ? [filters] : [])] as const,
  details: () => [...quizKeys.all, "detail"] as const,
  detail: (id: string) => [...quizKeys.details(), id] as const,
  assignments: () => [...quizKeys.all, "assignments"] as const,
  mineAssignments: () => [...quizKeys.assignments(), "mine"] as const,
  coursePricing: (courseId: string) =>
    [...quizKeys.all, "course-pricing", courseId] as const,
  courseAssignments: (courseId: string) =>
    [...quizKeys.assignments(), "course", courseId] as const,
  attempt: (id: string) => [...quizKeys.all, "attempt", id] as const,
  result: (id: string) => [...quizKeys.all, "result", id] as const,
  history: () => [...quizKeys.all, "history"] as const,
  analytics: (assignmentId: string) =>
    [...quizKeys.all, "analytics", assignmentId] as const,
  submission: (
    assignmentId: string,
    studentId: string,
    attemptId: string | null,
  ) =>
    [
      ...quizKeys.all,
      "submission",
      assignmentId,
      studentId,
      attemptId ?? "latest",
    ] as const,
  courseAnalytics: (courseId: string) =>
    [...quizKeys.all, "course-analytics", courseId] as const,
  studentReport: (studentId: string) =>
    [...quizKeys.all, "student-report", studentId] as const,
  pricingPreview: (courseId: string, assignmentId: string) =>
    [
      ...quizKeys.assignments(),
      "pricing-preview",
      courseId,
      assignmentId,
    ] as const,
};
