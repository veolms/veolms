import { walkNoteBlocks } from "@veolms/lesson-notes";
import { useLessonNoteDraft, useNoteLinks } from "../../services/lesson-notes";
import { useCourseQuizAssignments, useQuiz } from "../../services/quizzes";

/** One quiz of the lesson, as the Quiz part's list shows it. */
export interface LessonQuizItem {
  quizId: string;
  title: string;
  /** Unknown until the quiz is loaded. */
  questionCount: number | null;
  status: "published" | "draft";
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
): { items: LessonQuizItem[]; hasLessonQuiz: boolean; isLoading: boolean } {
  const assignments = useCourseQuizAssignments(courseId, { enabled });
  const assignment = assignments.data?.find(
    (item) => item.lessonId === lessonId,
  );
  const lessonQuiz = useQuiz(assignment?.quizId, { enabled });
  const draft = useLessonNoteDraft(courseId, lessonId, { enabled });

  const noteQuizIds: string[] = [];
  walkNoteBlocks(draft.data?.doc.blocks ?? [], (block) => {
    if (
      block.type === "quiz" &&
      block.quizId !== assignment?.quizId &&
      !noteQuizIds.includes(block.quizId)
    )
      noteQuizIds.push(block.quizId);
  });
  const links = useNoteLinks(
    courseId,
    lessonId,
    { quizIds: noteQuizIds, assignmentIds: [] },
    { enabled },
  );

  const items: LessonQuizItem[] = [];
  if (assignment) {
    const quiz =
      lessonQuiz.data?.id === assignment.quizId ? lessonQuiz.data : undefined;
    items.push({
      quizId: assignment.quizId,
      title: quiz?.title ?? assignment.quizTitle,
      questionCount: quiz?.editableVersion?.questions.length ?? null,
      status: quiz?.status === "published" ? "published" : "draft",
      usedIn: "lesson",
    });
  }
  for (const quizId of noteQuizIds) {
    const entry = links.data?.quizzes.find((item) => item.quizId === quizId);
    // A deleted quiz cannot be opened: the note says so where it was.
    if (entry?.problem === "deleted") continue;
    items.push({
      quizId,
      title: entry?.title ?? "Quiz",
      questionCount:
        entry?.problem === "unpublished"
          ? null
          : (entry?.questionCount ?? null),
      status: entry && entry.problem !== "unpublished" ? "published" : "draft",
      usedIn: "note",
    });
  }

  return {
    items,
    hasLessonQuiz: Boolean(assignment),
    isLoading: enabled && (assignments.isPending || draft.isPending),
  };
}
