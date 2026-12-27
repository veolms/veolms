import { usePageSave } from "../../editing/save";
import { useCourseQuizAssignments, useQuiz } from "../../services/quizzes";
import { useSavedNoteLinks } from "./useSavedNoteLinks";

/** One quiz of the lesson, as the Quiz part's list shows it. */
export interface LessonQuizItem {
  quizId: string;
  title: string;
  /** Unknown until the quiz is loaded. */
  questionCount: number | null;
  status: "published" | "draft";
  /** A published quiz has edits that learners do not have yet. */
  hasUnpublishedChanges: boolean;
  /** On the lesson itself, or in a Check yourself block of its notes. */
  usedIn: "lesson" | "note";
}

/**
 * The lesson's quizzes: its own (the one assigned to it) first, then each
 * quiz its saved notes link, once, in the notes' order. `enabled` false only
 * reads what is already loaded (asks the API for nothing).
 */
export function useLessonQuizzes(
  courseId: string,
  lessonId: string,
  enabled: boolean,
): {
  items: LessonQuizItem[];
  hasLessonQuiz: boolean;
  isLoading: boolean;
  /** The lesson's quizzes could not be read: not the same as "none". */
  isError: boolean;
  refetch: () => void;
} {
  const assignments = useCourseQuizAssignments(courseId, {
    enabled,
    refetchOnWindowFocus: enabled,
  });
  // A quiz waiting to be deleted (or taken off the lesson) at Save stays
  // hidden, whatever a refetch of the assignments brings back.
  const { queuedDeletes } = usePageSave();
  const assignment = assignments.data?.find(
    (item) =>
      item.lessonId === lessonId &&
      !queuedDeletes.has(`quiz:${item.quizId}`) &&
      !queuedDeletes.has(`quiz-detach:${item.id}`),
  );
  const lessonQuiz = useQuiz(assignment?.quizId, { enabled });
  // The note's quizzes, from the one answer the whole page counts with.
  const note = useSavedNoteLinks(courseId, lessonId, enabled);
  const noteQuizIds = note.quizIds.filter((id) => id !== assignment?.quizId);

  const items: LessonQuizItem[] = [];
  if (assignment) {
    const quiz =
      lessonQuiz.data?.id === assignment.quizId ? lessonQuiz.data : undefined;
    items.push({
      quizId: assignment.quizId,
      title: quiz?.title ?? assignment.quizTitle,
      // The version the lesson is on (what learners get), else the draft.
      questionCount:
        quiz?.versions.find((v) => v.id === assignment.quizVersionId)
          ?.questionCount ??
        quiz?.editableVersion?.questions.length ??
        null,
      status: quiz?.status === "published" ? "published" : "draft",
      hasUnpublishedChanges:
        quiz?.editableVersion?.publishedAt === null &&
        quiz.versions.some((version) => version.publishedAt !== null),
      usedIn: "lesson",
    });
  }
  for (const quizId of noteQuizIds) {
    const entry = note.links?.quizzes.find((item) => item.quizId === quizId);
    // A deleted quiz cannot be opened: the note says so where it was.
    if (entry?.problem === "deleted") continue;
    if (queuedDeletes.has(`quiz:${quizId}`)) continue;
    items.push({
      quizId,
      title: entry?.title ?? "Quiz",
      questionCount:
        entry?.problem === "unpublished"
          ? null
          : (entry?.questionCount ?? null),
      status: entry && entry.problem !== "unpublished" ? "published" : "draft",
      hasUnpublishedChanges: false,
      usedIn: "note",
    });
  }

  return {
    items,
    hasLessonQuiz: Boolean(assignment),
    isLoading: enabled && (assignments.isPending || note.isPending),
    isError: enabled && assignments.isError && !assignments.data,
    refetch: () => void assignments.refetch(),
  };
}
