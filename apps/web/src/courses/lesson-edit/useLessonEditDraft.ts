import { useCallback, useEffect, useRef, useState } from "react";
import {
  flushKeptWork,
  forgetKept,
  keepEarly,
  keptKey,
  LEGACY_BASE,
  LEGACY_TAB,
  moveEarlyTrail,
  newSitting,
  sameValue,
  useEditorDrafts,
  useKeptValue,
  type EarlyTrail,
  type KeptRecord,
} from "../../editing/drafts";
import type { StudioLessonContentType } from "../curriculum/LessonContentTypeSelector";
import {
  getLessonEditorDraftStorageKey,
  isLegacyFieldValue,
  moveLegacyDrafts,
} from "../course-editor/lessonEditorDraft";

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

type FieldName = keyof LessonPageFields;

/**
 * Each lesson field's kept-work path and words. The curriculum's lesson
 * card keeps the same paths: a change made on either is offered on both.
 */
export const LESSON_FIELD_KEPT: Record<
  FieldName,
  { path: string; label: string }
> = {
  title: { path: "lesson.title", label: "Lesson title" },
  description: { path: "lesson.description", label: "Description" },
  contentType: { path: "lesson.contentType", label: "Content kind" },
  isPublished: { path: "lesson.isPublished", label: "Published" },
  isPreview: { path: "lesson.isPreview", label: "Free preview" },
  readingBody: { path: "lesson.readingBody", label: "Reading text" },
};

const FIELD_NAMES = Object.keys(LESSON_FIELD_KEPT) as FieldName[];

/**
 * Its own tab id, not the card's `LEGACY_TAB`: both old drafts can hold the
 * same field, and a shared key would let one record's removal delete the other.
 */
const LEGACY_PAGE_TAB = `${LEGACY_TAB}-page`;

/**
 * The draft this page kept in localStorage before it kept its work in
 * IndexedDB: moved once into kept records (offered, never applied
 * silently) and removed there once stored (see `moveLegacyDrafts`).
 */
export function moveLegacyLessonPageDraft(
  userId: string,
  courseId: string,
  lessonId: string,
): KeptRecord[] {
  if (typeof window === "undefined") return [];
  const storageKey = `${getLessonEditorDraftStorageKey(courseId, lessonId)}:page`;
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as {
      fields?: LessonPageDraft;
      savedAt?: string;
    };
    const updatedAt = Date.parse(String(parsed.savedAt)) || Date.now();
    const fields = parsed.fields ?? {};
    const keyOf = (name: FieldName) =>
      keptKey(
        userId,
        courseId,
        lessonId,
        LESSON_FIELD_KEPT[name].path,
        LEGACY_PAGE_TAB,
      );
    const names = FIELD_NAMES.filter((name) =>
      isLegacyFieldValue(name, fields[name]),
    );
    const records = names.map((name) => ({
      key: keyOf(name),
      userId,
      courseId,
      lessonId,
      path: LESSON_FIELD_KEPT[name].path,
      tabId: LEGACY_PAGE_TAB,
      label: LESSON_FIELD_KEPT[name].label,
      value: fields[name],
      base: LEGACY_BASE,
      updatedAt,
    }));
    return moveLegacyDrafts([
      {
        storageKey,
        records,
        fields: Object.fromEntries(names.map((name) => [keyOf(name), name])),
        under: "fields",
      },
    ]);
  } catch {
    return [];
  }
}

const isEmptyDraft = (draft: LessonPageDraft) =>
  Object.keys(draft).length === 0;

/**
 * Keeps one lesson field on this computer while it differs from the
 * server's (see `useKeptValue`).
 */
function useKeptLessonField<F extends FieldName>(
  name: F,
  draft: LessonPageDraft,
  saved: LessonPageFields | undefined,
  setField: (name: F, value: LessonPageFields[F]) => void,
  trails: { current: Map<FieldName, EarlyTrail> },
) {
  const { path, label } = LESSON_FIELD_KEPT[name];
  return useKeptValue<LessonPageFields[F]>({
    path,
    label,
    value: (draft[name] ?? saved?.[name]) as LessonPageFields[F],
    server: saved?.[name],
    apply: (value) => setField(name, value),
    // A change made before the drafts were read keeps the values it went through.
    earlyTrail: (next) => moveEarlyTrail(trails.current.get(name), next).trail,
  });
}

/**
 * The page's unsaved lesson fields. Every change is kept on this computer
 * (IndexedDB, see `editing/drafts`) and offered back when the page opens
 * again; the server's `detailsVersion` the changes started from goes with
 * Save lesson, so a save over someone else's is refused.
 */
export function useLessonEditDraft(
  serverVersion: number | undefined,
  saved: LessonPageFields | undefined,
) {
  const serverVersionRef = useRef(serverVersion);
  serverVersionRef.current = serverVersion;
  const [state, setState] = useState<{
    draft: LessonPageDraft;
    baseVersion: number | undefined;
  }>(() => ({ draft: {}, baseVersion: serverVersion }));

  const setDraft = useCallback(
    (update: LessonPageDraft | ((draft: LessonPageDraft) => LessonPageDraft)) =>
      setState((previous) => {
        const draft =
          typeof update === "function" ? update(previous.draft) : update;
        // Changes start from the version on screen when the first is made.
        const baseVersion = isEmptyDraft(previous.draft)
          ? serverVersionRef.current
          : previous.baseVersion;
        return { draft, baseVersion };
      }),
    [],
  );

  const setField = useCallback(
    <F extends FieldName>(name: F, value: LessonPageFields[F]) =>
      setDraft((previous) => ({ ...previous, [name]: value })),
    [setDraft],
  );

  // The values each changed field held, for an early record's `trail`: a save
  // sent one of them, so a reload that finds it on the server knows it as this
  // typing's own, not someone else's. The usual record starts from it too.
  const valueTrails = useRef(new Map<FieldName, EarlyTrail>());
  const kept = {
    title: useKeptLessonField(
      "title",
      state.draft,
      saved,
      setField,
      valueTrails,
    ),
    description: useKeptLessonField(
      "description",
      state.draft,
      saved,
      setField,
      valueTrails,
    ),
    contentType: useKeptLessonField(
      "contentType",
      state.draft,
      saved,
      setField,
      valueTrails,
    ),
    isPublished: useKeptLessonField(
      "isPublished",
      state.draft,
      saved,
      setField,
      valueTrails,
    ),
    isPreview: useKeptLessonField(
      "isPreview",
      state.draft,
      saved,
      setField,
      valueTrails,
    ),
    readingBody: useKeptLessonField(
      "readingBody",
      state.draft,
      saved,
      setField,
      valueTrails,
    ),
  };
  const keptRef = useRef(kept);
  keptRef.current = kept;

  // A field changed before what was kept had been read cannot be staged by
  // `useKeptValue` yet, and leaving ends the page without another render:
  // such a change is kept as it goes, under a key of this page's own.
  const drafts = useEditorDrafts();
  const [sitting] = useState(newSitting);
  /** The key written per field before the drafts were read, in this sitting. */
  const earlyKeys = useRef(new Map<FieldName, string>());
  const unread = useRef({ drafts, draft: state.draft, saved });
  unread.current = { drafts, draft: state.draft, saved };
  useEffect(() => {
    for (const name of FIELD_NAMES) {
      if (name in state.draft) {
        valueTrails.current.set(
          name,
          moveEarlyTrail(valueTrails.current.get(name), state.draft[name]),
        );
      } else valueTrails.current.delete(name);
    }
  }, [state.draft]);
  useEffect(() => {
    const keepUnread = () => {
      const { drafts: now, draft, saved: server } = unread.current;
      if (!now || now.ready || !server) return;
      let written = false;
      for (const name of FIELD_NAMES) {
        if (name in draft && !sameValue(draft[name], server[name])) {
          earlyKeys.current.set(
            name,
            keepEarly(now, sitting, {
              path: LESSON_FIELD_KEPT[name].path,
              label: LESSON_FIELD_KEPT[name].label,
              value: draft[name],
              base: server[name],
              trail: moveEarlyTrail(valueTrails.current.get(name), draft[name])
                .trail,
            }),
          );
          written = true;
          continue;
        }
        // Back to the server's value (or saved): an earlier capture of this
        // sitting would offer an edit that was undone. Other sittings' stay.
        const earlier = earlyKeys.current.get(name);
        if (earlier === undefined) continue;
        earlyKeys.current.delete(name);
        forgetKept(earlier);
        written = true;
      }
      if (written) void flushKeptWork(true);
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") keepUnread();
    };
    window.addEventListener("pagehide", keepUnread, true);
    document.addEventListener("visibilitychange", onVisibility, true);
    return () => {
      window.removeEventListener("pagehide", keepUnread, true);
      document.removeEventListener("visibilitychange", onVisibility, true);
      keepUnread();
    };
  }, [sitting]);

  // Once the drafts are read, the usual records (staged by the hooks above in
  // the same commit) stand in their place: the early ones would only be offered
  // again after a save, as work someone else kept.
  const ready = drafts?.ready ?? false;
  useEffect(() => {
    if (!ready || earlyKeys.current.size === 0) return;
    const keys = [...earlyKeys.current.values()];
    earlyKeys.current.clear();
    void flushKeptWork(true).then(() => keys.forEach((key) => forgetKept(key)));
  }, [ready]);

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

  /**
   * After Save lesson: drops each sent field still showing what was sent,
   * and keeps any typed on during the save (now starting from what was
   * sent).
   */
  const settleSaved = useCallback(
    (sent: LessonPageDraft, version: number | undefined) => {
      setState((previous) => {
        const draft = { ...previous.draft };
        for (const name of FIELD_NAMES) {
          if (name in sent && draft[name] === sent[name]) delete draft[name];
        }
        return { draft, baseVersion: version ?? previous.baseVersion };
      });
      for (const name of FIELD_NAMES) {
        if (name in sent) {
          // Confirmed: what was typed since starts from what was sent, so the
          // values before it (the save's own and older) are no longer this
          // typing's: another author's save of one of them is a clash.
          const typed = unread.current.draft[name];
          if (name in unread.current.draft && typed !== sent[name]) {
            valueTrails.current.set(name, { last: typed, trail: [] });
          } else valueTrails.current.delete(name);
          (keptRef.current[name].confirmSaved as (value: unknown) => void)(
            sent[name],
          );
        }
      }
    },
    [],
  );

  return {
    draft: state.draft,
    setDraft,
    /** The version to send with Save lesson. */
    baseVersion: isEmptyDraft(state.draft) ? serverVersion : state.baseVersion,
    rebase,
    settleSaved,
  };
}
