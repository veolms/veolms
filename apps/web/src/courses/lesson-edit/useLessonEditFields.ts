import { useCallback, useEffect, useMemo, useState } from "react";
import type { CourseLesson } from "@veolms/contracts";
import type { StudioLessonContentType } from "../curriculum/LessonContentTypeSelector";
import { getSavedReadingBody } from "../course-editor/curriculumItems";
import {
  buildLessonChanges,
  type LessonDraftState,
  type LessonSavedState,
} from "./buildLessonChanges";
import { LESSON_CHANGED_MESSAGE, useLessonSave } from "./useLessonSave";
import {
  useLessonEditDraft,
  type LessonPageFields,
} from "./useLessonEditDraft";

type SavedFields = LessonSavedState & {
  description: string;
  contentMediaId: string | null;
  isPublished: boolean;
  isPreview: boolean;
  readingBody: string;
};

const savedFieldsOf = (lesson: CourseLesson): SavedFields => ({
  title: lesson.title,
  description: lesson.description ?? "",
  contentType: lesson.contentType,
  contentMediaId: lesson.contentMediaId ?? null,
  isPublished: lesson.isPublished,
  isPreview: lesson.isPreview,
  readingBody: getSavedReadingBody(lesson),
});

export type LessonSaveProblem =
  | { kind: "changedElsewhere"; message: string }
  | { kind: "error"; message: string };

/**
 * The lesson fields Save lesson saves together (title, content type,
 * Published, Free preview, description, reading text): what is on screen,
 * what changed, and the save itself. The server's lesson is the base; only
 * what was changed here is kept apart (and in the browser), so a change
 * saved elsewhere shows for every field not touched on this page.
 */
export function useLessonEditFields(courseId: string, lesson: CourseLesson) {
  // Right after a save the course data may not have been asked again yet:
  // what was saved stands in for it until the server's version catches up.
  const [justSaved, setJustSaved] = useState<{
    version: number;
    fields: SavedFields;
  } | null>(null);
  const serverVersion = lesson.detailsVersion;
  const showJustSaved =
    justSaved !== null && (serverVersion ?? -1) < justSaved.version;
  const saved = useMemo(
    () =>
      showJustSaved && justSaved ? justSaved.fields : savedFieldsOf(lesson),
    [justSaved, lesson, showJustSaved],
  );
  const savedVersion = showJustSaved ? justSaved?.version : serverVersion;

  const savedFields = useMemo<LessonPageFields>(
    () => ({
      title: saved.title,
      description: saved.description,
      contentType: saved.contentType as StudioLessonContentType,
      isPublished: saved.isPublished,
      isPreview: saved.isPreview,
      readingBody: saved.readingBody,
    }),
    [saved],
  );
  const pageDraft = useLessonEditDraft(savedVersion, savedFields);
  const { draft, setDraft, baseVersion, rebase, settleSaved } = pageDraft;

  const fields: LessonPageFields = {
    title: draft.title ?? saved.title,
    description: draft.description ?? saved.description,
    // An old "quiz" lesson keeps its kind until another is chosen, as on
    // the card (the selector offers no quiz kind).
    contentType:
      draft.contentType ?? (saved.contentType as StudioLessonContentType),
    isPublished: draft.isPublished ?? saved.isPublished,
    isPreview: draft.isPreview ?? saved.isPreview,
    readingBody: draft.readingBody ?? saved.readingBody,
  };
  const draftState: LessonDraftState = {
    ...fields,
    contentMediaId: saved.contentMediaId,
    durationSeconds: lesson.durationSeconds,
    contents: lesson.contents,
  };
  const changes = buildLessonChanges(draftState, saved);
  const dirty = !changes.isEmpty;

  // A field changed back to exactly what is saved (or saved elsewhere to
  // the same) is no longer a change. Compared as typed: a title is not
  // trimmed while it is being written.
  useEffect(() => {
    const same = (Object.keys(draft) as (keyof LessonPageFields)[]).filter(
      (field) => draft[field] === saved[field],
    );
    if (same.length === 0) return;
    setDraft((previous) => {
      const next = { ...previous };
      for (const field of same) {
        if (next[field] === saved[field]) delete next[field];
      }
      return next;
    });
  }, [draft, saved, setDraft]);

  const update = useCallback(
    (patch: Partial<LessonPageFields>) =>
      setDraft((previous) => ({ ...previous, ...patch })),
    [setDraft],
  );

  const { save: saveLesson, isSaving } = useLessonSave(courseId);
  const [problem, setProblem] = useState<LessonSaveProblem | null>(null);

  const save = async (): Promise<boolean> => {
    if (!fields.title.trim()) {
      setProblem({ kind: "error", message: "Lesson title cannot be empty." });
      return false;
    }
    if (changes.isEmpty) return true;
    setProblem(null);
    const result = await saveLesson(
      { lessonId: lesson.id, ...changes.fields },
      { detailsVersion: baseVersion, courseId },
    );
    if (!result.ok) {
      // A first step may have saved: its version is kept, so a retry is not
      // refused as a change made elsewhere. The changes stay on screen.
      rebase(result.detailsVersion);
      setProblem(
        "changedElsewhere" in result
          ? { kind: "changedElsewhere", message: LESSON_CHANGED_MESSAGE }
          : {
              kind: "error",
              message: result.error.message || "The lesson could not be saved.",
            },
      );
      return false;
    }
    if (result.detailsVersion !== undefined) {
      const { snapshot } = changes;
      setJustSaved({
        version: result.detailsVersion,
        fields: {
          title: snapshot.title,
          description: snapshot.description,
          contentType: snapshot.contentType,
          contentMediaId: snapshot.contentMediaId,
          isPublished: snapshot.isPublished,
          isPreview: snapshot.isPreview,
          readingBody: snapshot.readingBody,
        },
      });
    }
    // Fields typed on during the save stay (and stay kept).
    const sent: Partial<LessonPageFields> = {};
    for (const name of Object.keys(draft) as (keyof LessonPageFields)[]) {
      (sent as Record<string, unknown>)[name] = fields[name];
    }
    settleSaved(sent, result.detailsVersion);
    return true;
  };

  return {
    /** What the fields hold on screen. */
    fields,
    /** The lesson as saved (or just saved). */
    saved,
    update,
    dirty,
    /** Which parts hold unsaved changes. */
    dirtyParts: {
      title: "title" in changes.fields,
      content:
        "contentType" in changes.fields ||
        "contentMediaId" in changes.fields ||
        "isPublished" in changes.fields ||
        "isPreview" in changes.fields ||
        changes.readingChanged,
      description: "description" in changes.fields,
    },
    save,
    isSaving,
    problem,
    dismissProblem: () => setProblem(null),
  };
}
