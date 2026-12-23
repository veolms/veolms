export const codingKeys = {
  all: ["coding-practice"] as const,
  courseExercises: (courseId: string) =>
    [...codingKeys.all, "course-exercises", courseId] as const,
  exercise: (id: string) => [...codingKeys.all, "exercise", id] as const,
  coursePractice: (courseId: string) =>
    [...codingKeys.all, "course-practice", courseId] as const,
  lecturePractice: (courseId: string, lessonId: string) =>
    [...codingKeys.all, "lecture-practice", courseId, lessonId] as const,
  practice: (assignmentId: string, preview = false) =>
    preview
      ? ([...codingKeys.all, "practice", assignmentId, "preview"] as const)
      : ([...codingKeys.all, "practice", assignmentId] as const),
  solution: (assignmentId: string, preview = false) =>
    preview
      ? ([...codingKeys.all, "solution", assignmentId, "preview"] as const)
      : ([...codingKeys.all, "solution", assignmentId] as const),
  submissions: (assignmentId: string) =>
    [...codingKeys.all, "submissions", assignmentId] as const,
  /** One submit, read by its attempt id; `attempts` is the prefix for one lab. */
  attempts: (assignmentId: string) =>
    [...codingKeys.all, "attempt", assignmentId] as const,
  attempt: (assignmentId: string, attemptId: string) =>
    [...codingKeys.attempts(assignmentId), attemptId] as const,
  stats: (courseId: string | null) =>
    [...codingKeys.all, "stats", courseId ?? "all"] as const,
  practiceCourses: () => [...codingKeys.all, "practice-courses"] as const,
  analytics: (assignmentId: string) =>
    [...codingKeys.all, "analytics", assignmentId] as const,
  learnerSubmissions: (assignmentId: string, studentId: string) =>
    [
      ...codingKeys.all,
      "learner-submissions",
      assignmentId,
      studentId,
    ] as const,
};
