import type { LessonPartKind } from "../../components/lesson-editor/partIdentity";

/** The parts of a lesson the Edit lesson page shows, one at a time. */
export type LessonEditPart = LessonPartKind;

export interface LessonEditPartInfo {
  id: LessonEditPart;
  label: string;
  group: "lesson" | "learn";
}

/** In the side list's order. */
export const LESSON_EDIT_PARTS: readonly LessonEditPartInfo[] = [
  { id: "content", label: "Content", group: "lesson" },
  { id: "description", label: "Description", group: "lesson" },
  { id: "resources", label: "Resources", group: "lesson" },
  { id: "notes", label: "Notes", group: "learn" },
  { id: "quiz", label: "Quiz", group: "learn" },
  { id: "practice", label: "Practice", group: "learn" },
];

export const LESSON_EDIT_GROUP_LABELS: Record<
  LessonEditPartInfo["group"],
  string
> = {
  lesson: "Lesson",
  learn: "Learn and practise",
};

export function isLessonEditPart(
  value: string | null | undefined,
): value is LessonEditPart {
  return LESSON_EDIT_PARTS.some((part) => part.id === value);
}
