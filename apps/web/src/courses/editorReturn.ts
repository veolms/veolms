import { useCallback } from "react";
import { useLocation, useNavigate } from "react-router";
import {
  isCourseEditEditorPath,
  isCourseLessonEditPath,
} from "./courseEditorRouting";

/**
 * The page an editor (Edit course, Edit lesson) was opened from, kept in
 * the history entry's state: the app's navigation writes it when a page
 * opens an editor (academy-layout.tsx) and keeps it while the person moves
 * between parts of the same course's editors. The editors' Back returns
 * there. Only this app's own paths are ever kept or followed.
 */
export const EDITOR_RETURN_STATE_KEY = "editorReturnPath";
/** That page's own history position (React Router's `idx`), kept with it. */
export const EDITOR_RETURN_INDEX_KEY = "editorReturnIndex";

const ORIGIN_BASE = "https://editor-return.invalid";

/**
 * `value` as a path of this app ("/courses?tab=mine"), or null: anything
 * that is not a string, does not start with one "/", or would leave the
 * site (`//host`, `/\host`, `https:`…) is refused.
 */
export function safeInternalPath(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2048) return null;
  if (!value.startsWith("/") || value.startsWith("//")) return null;
  if (value.startsWith("/\\")) return null;
  let url: URL;
  try {
    url = new URL(value, ORIGIN_BASE);
  } catch {
    return null;
  }
  if (url.origin !== ORIGIN_BASE) return null;
  return `${url.pathname}${url.search}${url.hash}`;
}

/** An Edit course or Edit lesson page (not Create course). */
export function isEditorPagePath(path: string): boolean {
  const pathname = path.split(/[?#]/, 1)[0] ?? "";
  return isCourseEditEditorPath(pathname) || isCourseLessonEditPath(pathname);
}

/** The course id in an editor path, or null. */
export function editorCourseId(path: string): string | null {
  const pathname = path.split(/[?#]/, 1)[0] ?? "";
  if (!isEditorPagePath(pathname)) return null;
  return pathname.split("/")[2] ?? null;
}

/**
 * What the navigation state should hold after moving from `fromPath` to
 * `toPath`, given what it holds now (`held`): the page an editor is opened
 * from and its history position (`fromIndex`) are set when an editor is
 * opened from another page, kept while moving inside the same course's
 * editors, and dropped anywhere else (null).
 */
export function nextEditorReturn(
  fromPath: string,
  toPath: string,
  held: Record<string, unknown>,
  fromIndex: number | null,
): { path: string; index: number | null } | null {
  const toCourse = editorCourseId(toPath);
  if (!toCourse) return null;
  const fromCourse = editorCourseId(fromPath);
  if (fromCourse === null) {
    const path = safeInternalPath(fromPath);
    return path ? { path, index: fromIndex } : null;
  }
  if (fromCourse !== toCourse) return null;
  const path = safeInternalPath(held[EDITOR_RETURN_STATE_KEY]);
  return path
    ? { path, index: historyPosition(held[EDITOR_RETURN_INDEX_KEY]) }
    : null;
}

/** A history position, if `value` is one. */
function historyPosition(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0
    ? value
    : null;
}

/** The return path in a history entry's state, if it is a safe one. */
export function readEditorReturnPath(state: unknown): string | null {
  if (!state || typeof state !== "object") return null;
  const path = safeInternalPath(
    (state as Record<string, unknown>)[EDITOR_RETURN_STATE_KEY],
  );
  // Never back into an editor: that page has its own way back.
  return path && !isEditorPagePath(path) ? path : null;
}

/** What Back says for a page it returns to. */
export function editorReturnLabel(path: string): {
  label: string;
  name: string;
} {
  const pathname = path.split(/[?#]/, 1)[0] ?? "/";
  if (pathname.startsWith("/learn/")) {
    return { label: "Lesson", name: "Back to the lesson" };
  }
  if (/^\/courses\/[^/]+\/overview$/u.test(pathname)) {
    return { label: "Course page", name: "Back to the course page" };
  }
  if (pathname === "/courses" || pathname.startsWith("/courses/")) {
    return { label: "Courses", name: "Back to Courses" };
  }
  if (pathname === "/quizzes") {
    return { label: "Quizzes", name: "Back to Quizzes" };
  }
  if (pathname === "/" || pathname === "/home") {
    return { label: "Home", name: "Back to Home" };
  }
  return { label: "Back", name: "Back" };
}

/** React Router keeps each entry's position in this session in `idx`. */
export function currentHistoryIndex(): number | null {
  if (typeof window === "undefined") return null;
  return historyPosition(
    (window.history.state as { idx?: unknown } | null)?.idx,
  );
}

export interface EditorBack {
  /** Where Back goes: the page the editor came from, or the fallback. */
  href: string;
  label: string;
  /** Its accessible name ("Back to the lesson"). */
  name: string;
  /** Goes there (a link's own click should be prevented first). */
  go: () => void;
}

/**
 * Back for an editor: the page it was opened from (from the history
 * entry's state), else `fallback`. When that page's history entry is
 * still behind this one, Back steps back to it, so the page comes back as
 * it was left (its scroll, its open lesson); otherwise (a new tab, a
 * position not known) it opens the page.
 */
export function useEditorBack(fallback: {
  href: string;
  label: string;
  name: string;
}): EditorBack {
  const location = useLocation();
  const navigate = useNavigate();
  const origin = readEditorReturnPath(location.state);
  const originIndex =
    origin && location.state && typeof location.state === "object"
      ? historyPosition(
          (location.state as Record<string, unknown>)[EDITOR_RETURN_INDEX_KEY],
        )
      : null;

  const target = origin ?? fallback.href;
  const words = origin ? editorReturnLabel(origin) : fallback;

  const go = useCallback(() => {
    const current = currentHistoryIndex();
    if (originIndex !== null && current !== null && originIndex < current) {
      void navigate(originIndex - current);
      return;
    }
    void navigate(target);
  }, [navigate, originIndex, target]);

  return { href: target, label: words.label, name: words.name, go };
}
