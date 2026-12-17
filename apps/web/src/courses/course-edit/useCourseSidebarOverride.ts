import { createContext, useCallback, useState } from "react";
import type { SidebarMode } from "../../settings/settingsPreferences";
import { isCourseEditorPath } from "../courseEditorRouting";

/**
 * True while the app's own side menu is open as the full menu on the course
 * editor. The course frame reads it to fold its part list to icons.
 */
export const AppMenuOpenContext = createContext(false);

/**
 * What the side menu shows on the course editor, from the saved mode and
 * whether the person opened it for this visit. The saved mode itself is never
 * changed here.
 */
export function getCourseEditorSidebarMode(
  savedMode: SidebarMode,
  openForVisit: boolean,
): SidebarMode {
  // Opened for this visit: the full menu, even when it is saved as hidden.
  if (openForVisit) return "expanded";
  return savedMode === "hidden" ? "hidden" : "collapsed";
}

export interface CourseSidebarOverride {
  renderedMode: SidebarMode;
  onCourseEditor: boolean;
  /** Opens or folds the menu for this visit only. */
  toggle: () => void;
  appMenuOpen: boolean;
}

/**
 * On the course editor the app menu shows as its icon strip so the editor has
 * room. A toggle opens it for the visit; leaving the editor resets it. Away
 * from the editor the saved mode is shown as is.
 */
export function useCourseSidebarOverride(
  pathname: string,
  savedMode: SidebarMode,
): CourseSidebarOverride {
  const onCourseEditor = isCourseEditorPath(pathname);
  const [openForVisit, setOpenForVisit] = useState(false);
  if (!onCourseEditor && openForVisit) setOpenForVisit(false);
  const toggle = useCallback(() => {
    setOpenForVisit((current) => !current);
  }, []);

  if (!onCourseEditor) {
    return {
      renderedMode: savedMode,
      onCourseEditor,
      toggle,
      appMenuOpen: false,
    };
  }
  const renderedMode = getCourseEditorSidebarMode(savedMode, openForVisit);
  return {
    renderedMode,
    onCourseEditor,
    toggle,
    appMenuOpen: renderedMode === "expanded",
  };
}
