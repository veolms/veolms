import { createContext, useContext } from "react";

/** The open lesson, by the ids the VS Code extension looks it up with. */
export interface LessonEditorTarget {
  courseId: string;
  lessonId: string;
}

/**
 * Set by the lesson page for the lesson that is open; the "Open in VS Code"
 * button of that lesson's card reads it. Left unset (null) wherever the
 * lesson's ids are not known, and the button is not drawn.
 */
export const LessonEditorTargetContext =
  createContext<LessonEditorTarget | null>(null);

export function useLessonEditorTarget(): LessonEditorTarget | null {
  return useContext(LessonEditorTargetContext);
}
