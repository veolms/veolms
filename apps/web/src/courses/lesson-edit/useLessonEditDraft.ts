import { useCallback, useEffect, useRef, useState } from "react";
import type { StudioLessonContentType } from "../curriculum/LessonContentTypeSelector";
import { getLessonEditorDraftStorageKey } from "../course-editor/lessonEditorDraft";

/** The lesson fields the page saves together with Save lesson. */
export interface LessonPageFields {
  title: string;
  description: string;
  contentType: StudioLessonContentType;
  isPublished: boolean;
  isPreview: boolean;
  readingBody: string;
}

/** Only the fields changed on the page; the rest follow the server. */
export type LessonPageDraft = Partial<LessonPageFields>;

interface StoredPageDraft {
  fields: LessonPageDraft;
  /** The `detailsVersion` the changes started from. */
  baseVersion: number | null;
  savedAt: string;
}

const DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** The card's key plus ":page": the two tabs never restore each other's. */
const pageDraftKey = (courseId: string, lessonId: string) =>
  `${getLessonEditorDraftStorageKey(courseId, lessonId)}:page`;

function readStoredDraft(key: string): StoredPageDraft | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredPageDraft>;
    const savedAt = Date.parse(String(parsed.savedAt));
    if (
      !parsed.fields ||
      typeof parsed.fields !== "object" ||
      Number.isNaN(savedAt) ||
      Date.now() - savedAt > DRAFT_TTL_MS
    ) {
      window.localStorage.removeItem(key);
      return null;
    }
    return {
      fields: parsed.fields,
      baseVersion:
        typeof parsed.baseVersion === "number" ? parsed.baseVersion : null,
      savedAt: String(parsed.savedAt),
    };
  } catch {
    return null;
  }
}

function writeStoredDraft(key: string, draft: StoredPageDraft | null) {
  if (typeof window === "undefined") return;
  try {
    if (draft) window.localStorage.setItem(key, JSON.stringify(draft));
    else window.localStorage.removeItem(key);
  } catch {
    // Keeping the draft in the browser is best-effort.
  }
}

const isEmptyDraft = (draft: LessonPageDraft) =>
  Object.keys(draft).length === 0;

interface DraftState {
  draft: LessonPageDraft;
  baseVersion: number | undefined;
  /** A kept draft from before someone else saved: offered, not applied. */
  outdated: StoredPageDraft | null;
}

/**
 * The page's unsaved lesson fields, kept in this browser so a closed tab
 * or a reload does not lose them. A kept draft that started from an older
 * `detailsVersion` than the server's is offered (`outdatedDraft`), not
 * applied: someone else saved since.
 */
export function useLessonEditDraft(
  courseId: string,
  lessonId: string,
  serverVersion: number | undefined,
) {
  const key = pageDraftKey(courseId, lessonId);
  const serverVersionRef = useRef(serverVersion);
  serverVersionRef.current = serverVersion;

  const [state, setState] = useState<DraftState>(() => {
    const stored = readStoredDraft(key);
    if (!stored || isEmptyDraft(stored.fields)) {
      return { draft: {}, baseVersion: serverVersion, outdated: null };
    }
    const outdated =
      stored.baseVersion !== null &&
      serverVersion !== undefined &&
      stored.baseVersion < serverVersion;
    return outdated
      ? { draft: {}, baseVersion: serverVersion, outdated: stored }
      : {
          draft: stored.fields,
          baseVersion: stored.baseVersion ?? serverVersion,
          outdated: null,
        };
  });

  // While a kept draft is offered, nothing is written: the offer stays
  // until it is answered.
  useEffect(() => {
    if (state.outdated) return;
    if (isEmptyDraft(state.draft)) {
      writeStoredDraft(key, null);
      return;
    }
    writeStoredDraft(key, {
      fields: state.draft,
      baseVersion: state.baseVersion ?? null,
      savedAt: new Date().toISOString(),
    });
  }, [key, state]);

  const setDraft = useCallback(
    (update: LessonPageDraft | ((draft: LessonPageDraft) => LessonPageDraft)) =>
      setState((previous) => {
        const draft =
          typeof update === "function" ? update(previous.draft) : update;
        // Changes start from the version on screen when the first is made.
        const baseVersion = isEmptyDraft(previous.draft)
          ? serverVersionRef.current
          : previous.baseVersion;
        return { ...previous, draft, baseVersion };
      }),
    [],
  );

  /** A save answered with a newer version (part of it may have saved). */
  const rebase = useCallback(
    (version: number | undefined) =>
      setState((previous) =>
        version === undefined
          ? previous
          : { ...previous, baseVersion: version },
      ),
    [],
  );

  const restore = useCallback(
    () =>
      setState((previous) =>
        previous.outdated
          ? {
              draft: previous.outdated.fields,
              // Restored knowingly: it is saved over the newer version.
              baseVersion: serverVersionRef.current,
              outdated: null,
            }
          : previous,
      ),
    [],
  );

  const discard = useCallback(() => {
    writeStoredDraft(key, null);
    setState((previous) => ({ ...previous, outdated: null }));
  }, [key]);

  return {
    draft: state.draft,
    setDraft,
    /** The version to send with Save lesson. */
    baseVersion: isEmptyDraft(state.draft) ? serverVersion : state.baseVersion,
    rebase,
    outdatedDraft: state.outdated ? { savedAt: state.outdated.savedAt } : null,
    restore,
    discard,
  };
}
