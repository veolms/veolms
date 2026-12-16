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
  /** One quiz inside the published notes, as a learner reads it. */
  noteQuiz: (courseId: string, lessonId: string, quizId: string) =>
    [...lessonNotesKeys.learner(courseId, lessonId), "quiz", quizId] as const,
  /** The quizzes and labs staff may link from this lesson's notes. */
  linkOptions: (courseId: string, lessonId: string) =>
    [...lessonNotesKeys.all, "link-options", courseId, lessonId] as const,
  /** Link checks for the ids in the draft; `ids` is a stable string of both lists. */
  links: (courseId: string, lessonId: string, ids: string) =>
    [...lessonNotesKeys.all, "links", courseId, lessonId, ids] as const,
  /** Every link check of every lesson (a quiz or lab changed somewhere). */
  allLinks: () => [...lessonNotesKeys.all, "links"] as const,
  /** Every link check of one lesson, whatever ids were asked about. */
  linksOfLesson: (courseId: string, lessonId: string) =>
    [...lessonNotesKeys.all, "links", courseId, lessonId] as const,
};
