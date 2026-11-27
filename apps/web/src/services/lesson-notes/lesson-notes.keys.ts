export const lessonNotesKeys = {
  all: ["lesson-notes"] as const,
  learner: (courseId: string, lessonId: string) =>
    [...lessonNotesKeys.all, "learner", courseId, lessonId] as const,
  learnerMedia: (courseId: string, lessonId: string, mediaId: string) =>
    [...lessonNotesKeys.learner(courseId, lessonId), "media", mediaId] as const,
};
