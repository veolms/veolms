import type { CourseLesson } from "@veolms/contracts";
import { useCourseCodingExercises } from "../../services/coding-practice";
import { useLessonNoteDraft } from "../../services/lesson-notes";
import { useCourseQuizAssignments, useQuiz } from "../../services/quizzes";
import { getFilledContentTypes } from "../course-editor/curriculumItems";
import type { LessonEditPart } from "./lessonEditParts";

const count = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

/**
 * The small count or ✓ beside each part in the side list. Only data the
 * page already has, or that the part loads anyway: the notes' ideas and the
 * quiz's questions show once that part has been opened (a ✓ before).
 */
export function useLessonPartBadges({
  courseId,
  lesson,
  readingBody,
  description,
  opensQuizzes,
  opensPractice,
}: {
  courseId: string;
  lesson: CourseLesson;
  /** The reading text and description on screen (maybe unsaved). */
  readingBody: string;
  description: string;
  opensQuizzes: boolean;
  opensPractice: boolean;
}): Partial<Record<LessonEditPart, string>> {
  // Read from what the notes editor loaded; asks the API for nothing.
  const notes = useLessonNoteDraft(courseId, lesson.id, { enabled: false });
  // The same course-wide lists the Quiz and Practice parts load.
  const assignments = useCourseQuizAssignments(courseId, {
    enabled: opensQuizzes,
  });
  const quizId =
    assignments.data?.find((assignment) => assignment.lessonId === lesson.id)
      ?.quizId ?? null;
  const quiz = useQuiz(quizId, { enabled: false });
  const exercises = useCourseCodingExercises(courseId, {
    enabled: opensPractice,
  });

  const badges: Partial<Record<LessonEditPart, string>> = {};
  if (
    lesson.contentMediaId ||
    getFilledContentTypes({ contents: lesson.contents, readingBody }).size > 0
  ) {
    badges.content = "✓";
  }
  if (description.trim()) badges.description = "✓";
  const files = lesson.resources?.length ?? 0;
  if (files) badges.resources = count(files, "file", "files");

  const blocks = notes.data?.doc.blocks;
  const ideas = blocks?.filter((block) => block.type === "idea").length ?? 0;
  if (ideas) badges.notes = count(ideas, "idea", "ideas");
  else if (blocks ? blocks.length > 0 : lesson.hasNotes) badges.notes = "✓";

  const questions = quiz.data?.editableVersion?.questions.length;
  if (questions) badges.quiz = count(questions, "question", "questions");
  else if (quizId) badges.quiz = "✓";

  // Staff see every lab of the lesson, note-only ones included.
  const labs =
    exercises.data?.filter((exercise) =>
      exercise.lectures.some((lecture) => lecture.lessonId === lesson.id),
    ).length ?? 0;
  if (labs) badges.practice = count(labs, "lab", "labs");

  return badges;
}
