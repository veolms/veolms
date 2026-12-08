import { createContext, useContext } from "react";

/**
 * True inside the Edit lesson page. A piece drawn outside the page's root
 * (the note builder's slide-in panel, portalled to the body) reads it to
 * take the page's depth colours there, and only there: the same piece in
 * the course editor keeps the site's own surfaces.
 */
export const LessonEditorDepthContext = createContext(false);

export function useInLessonEditorDepth(): boolean {
  return useContext(LessonEditorDepthContext);
}
