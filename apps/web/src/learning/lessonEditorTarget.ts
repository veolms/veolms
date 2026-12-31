import { createContext, useContext } from "react";
import { useHydrated } from "../courses/viewerCourseState";
import { useEmbedMode } from "../shell/embedMode";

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

/**
 * What "Open in VS Code" opens, or null where the button is not drawn: inside
 * the editor's own panel, before the page has hydrated, or where the lesson's
 * ids are not known. The lesson card asks too, to make room for the button.
 */
export function useShownLessonEditorTarget(): LessonEditorTarget | null {
  const target = useLessonEditorTarget();
  const embedded = useEmbedMode();
  const hydrated = useHydrated();
  return embedded || !hydrated ? null : target;
}
