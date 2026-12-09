import type {
  LessonContent,
  UpdateCourseLessonRequest,
} from "@veolms/contracts";
import { getApiError, type ApiError } from "../../lib/api-error";
import {
  useSetLessonContent,
  useUpdateCourseLesson,
} from "../../services/courses/courses.mutations";

/** What the API answers when the lesson changed since it was loaded (HTTP 409). */
export const LESSON_CHANGED_CODE = "LESSON_CHANGED";

export const LESSON_CHANGED_MESSAGE =
  "This lesson was changed in another tab or by someone else. Reload to see it.";

/**
 * The fields of a lesson to save. A field left out is not sent, so a caller
 * passes only what the person changed (the API asks for a permission per
 * field). `readingBody` is the document's text, saved after the lesson.
 */
export type LessonDraftFields = Pick<
  UpdateCourseLessonRequest,
  | "title"
  | "description"
  | "contentType"
  | "contentMediaId"
  | "isPreview"
  | "isPublished"
> & { readingBody?: string };

export type LessonSaveResult =
  | {
      ok: true;
      /** The version to send with the next save of this lesson. */
      detailsVersion: number | undefined;
      /** Every kind's content, when the reading text was saved. */
      contents?: LessonContent[];
    }
  | {
      ok: false;
      changedElsewhere: true;
      /** The newest version known (a first step may have saved). */
      detailsVersion: number | undefined;
    }
  | {
      ok: false;
      error: ApiError;
      /** The newest version known (a first step may have saved). */
      detailsVersion: number | undefined;
    };

export interface LessonSaveBase {
  /** The `detailsVersion` the lesson was loaded (or last saved) with. */
  detailsVersion: number | undefined;
  /** Save into this course instead of the hook's. */
  courseId?: string;
}

/**
 * The one way a lesson is saved: the lesson itself, then the reading text as
 * the document kind's content. The version the first answers with goes with
 * the second, and a save made from an older version is refused.
 */
export function useLessonSave(courseId: string | null) {
  const updateLesson = useUpdateCourseLesson();
  const setContent = useSetLessonContent();

  const save = async (
    lesson: LessonDraftFields & { lessonId: string },
    base: LessonSaveBase,
  ): Promise<LessonSaveResult> => {
    const targetCourseId = base.courseId ?? courseId;
    if (!targetCourseId) {
      return {
        ok: false,
        error: getApiError(new Error("No course")),
        detailsVersion: base.detailsVersion,
      };
    }
    const { lessonId, readingBody, ...changes } = lesson;
    let detailsVersion = base.detailsVersion;
    let contents: LessonContent[] | undefined;
    try {
      if (Object.keys(changes).length > 0) {
        const response = await updateLesson.mutateAsync({
          courseId: targetCourseId,
          lessonId,
          payload: {
            ...changes,
            ...(detailsVersion !== undefined
              ? { expectedDetailsVersion: detailsVersion }
              : {}),
          },
        });
        detailsVersion = response.detailsVersion ?? detailsVersion;
      }
      if (readingBody !== undefined) {
        const response = await setContent.mutateAsync({
          courseId: targetCourseId,
          lessonId,
          contentType: "document",
          payload: {
            body: readingBody.trim() ? readingBody : null,
            ...(detailsVersion !== undefined
              ? { expectedDetailsVersion: detailsVersion }
              : {}),
          },
        });
        detailsVersion = response.detailsVersion;
        contents = response.contents;
      }
    } catch (err: unknown) {
      const error = getApiError(err);
      if (error.code === LESSON_CHANGED_CODE) {
        return { ok: false, changedElsewhere: true, detailsVersion };
      }
      return { ok: false, error, detailsVersion };
    }
    return {
      ok: true,
      detailsVersion,
      ...(contents ? { contents } : {}),
    };
  };

  return { save, isSaving: updateLesson.isPending || setContent.isPending };
}
