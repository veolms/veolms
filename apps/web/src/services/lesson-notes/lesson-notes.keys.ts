export const lessonNotesKeys = {
  all: ["lesson-notes"] as const,
  learner: (courseId: string, lessonId: string) =>
    [...lessonNotesKeys.all, "learner", courseId, lessonId] as const,
  learnerMedia: (courseId: string, lessonId: string, mediaId: string) =>
    [...lessonNotesKeys.learner(courseId, lessonId), "media", mediaId] as const,
  /** Every learner's copy of any lesson's notes (published notes changed). */
  allLearner: () => [...lessonNotesKeys.all, "learner"] as const,
  /** The owner's draft, in the lesson studio. */
  draft: (courseId: string, lessonId: string) =>
    [...lessonNotesKeys.all, "draft", courseId, lessonId] as const,
};
