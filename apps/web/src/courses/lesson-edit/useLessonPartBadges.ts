import {
  LESSON_CONTENT_KINDS,
  type CourseLesson,
  type LessonContentKind,
} from "@veolms/contracts";
import { useCourseCodingExercises } from "../../services/coding-practice";
import { useLessonNoteDraft } from "../../services/lesson-notes";
import { useCourseQuizAssignments } from "../../services/quizzes";
import { getFilledContentTypes } from "../course-editor/curriculumItems";
import type { LessonEditPart } from "./lessonEditParts";
import { useLessonQuizzes } from "./useLessonQuizzes";

const count = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

/** The content types' names, as the Content part's type choices read. */
const CONTENT_TYPE_LABELS: Record<LessonContentKind, string> = {
  video: "Video",
  audio: "Audio",
  image: "Image",
  document: "Doc",
};

type PartWords = Partial<Record<LessonEditPart, string>>;

/**
 * What each part holds, in a word or a count: `badges` beside each part in
 * the rail (the Quiz's from useLessonQuizzes), `facts` in its part header
 * (until the parts give their own).
 * Only data the page already has, or that the part loads anyway: the notes'
 * ideas show once that part has been opened (a ✓ before).
 */
export function useLessonPartBadges({
  courseId,
  lesson,
  contentType,
  readingBody,
  description,
  opensQuizzes,
  opensPractice,
}: {
  courseId: string;
  lesson: CourseLesson;
  /** The content type chosen on screen (maybe unsaved). */
  contentType: string;
  /** The reading text and description on screen (maybe unsaved). */
  readingBody: string;
  description: string;
  opensQuizzes: boolean;
  opensPractice: boolean;
}): { badges: PartWords; facts: PartWords } {
  // Read from what the notes editor loaded; asks the API for nothing.
  const notes = useLessonNoteDraft(courseId, lesson.id, { enabled: false });
  // The same course-wide lists the Quiz and Practice parts load. The
  // quizzes' list is read by useLessonQuizzes for the Quiz badge.
  useCourseQuizAssignments(courseId, {
    enabled: opensQuizzes,
    // Back from another tab (the quiz builder), the badge must not count a
    // lesson quiz deleted there.
    refetchOnWindowFocus: opensQuizzes,
  });
  const quizzes = useLessonQuizzes(courseId, lesson.id, false).items.length;
  const exercises = useCourseCodingExercises(courseId, {
    enabled: opensPractice,
  });

  const badges: PartWords = {};
  const facts: PartWords = {};
  const filled = getFilledContentTypes({
    contents: lesson.contents,
    readingBody,
  });
  const chosen = isContentKind(contentType) ? contentType : null;
  if (
    chosen &&
    (filled.has(chosen) ||
      (chosen === lesson.contentType && Boolean(lesson.contentMediaId)))
  ) {
    badges.content = facts.content = CONTENT_TYPE_LABELS[chosen];
  }
  if (description.trim()) badges.description = "✓";
  const files = lesson.resources?.length ?? 0;
  if (files) {
    badges.resources = String(files);
    facts.resources = count(files, "file", "files");
  }

  const blocks = notes.data?.doc.blocks;
  const ideas = blocks?.filter((block) => block.type === "idea").length ?? 0;
  if (ideas) badges.notes = facts.notes = count(ideas, "idea", "ideas");
  else if (blocks ? blocks.length > 0 : lesson.hasNotes) badges.notes = "✓";

  // The lesson's own quiz and the ones its notes use, as far as they are
  // loaded (the Quiz part loads them).
  if (quizzes) badges.quiz = String(quizzes);

  // Staff see every lab of the lesson, note-only ones included.
  const labs =
    exercises.data?.filter((exercise) =>
      exercise.lectures.some((lecture) => lecture.lessonId === lesson.id),
    ).length ?? 0;
  if (labs) badges.practice = facts.practice = count(labs, "lab", "labs");

  return { badges, facts };
}

function isContentKind(value: string): value is LessonContentKind {
  return (LESSON_CONTENT_KINDS as readonly string[]).includes(value);
}
