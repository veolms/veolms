export const challengeKeys = {
  all: ["coding-challenge"] as const,
  overviews: () => [...challengeKeys.all, "overview"] as const,
  overview: (slug: string) => [...challengeKeys.overviews(), slug] as const,
  me: (slug: string) => [...challengeKeys.all, "me", slug] as const,
  basics: (slug: string) => [...challengeKeys.all, "basics", slug] as const,
  quickCheck: (slug: string) =>
    [...challengeKeys.all, "quick-check", slug] as const,
  patterns: (slug: string) => [...challengeKeys.all, "patterns", slug] as const,
  mine: () => [...challengeKeys.all, "mine"] as const,
  courses: () => [...challengeKeys.all, "course"] as const,
  course: (courseId: string) => [...challengeKeys.courses(), courseId] as const,
  assignments: () => [...challengeKeys.all, "assignment"] as const,
  assignment: (assignmentId: string) =>
    [...challengeKeys.assignments(), assignmentId] as const,
  file: (courseId: string) => [...challengeKeys.all, "file", courseId] as const,
};
