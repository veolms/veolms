import type {
  LessonContent,
  LessonContentKind,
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
 * field). `contentAttachments` saves uploaded/removed per-kind media before
 * the lesson PATCH (which also carries `thumbnailMediaId` if changed), and
 * `readingBody` is saved after the lesson.
 */
export type LessonDraftFields = Pick<
  UpdateCourseLessonRequest,
  | "title"
  | "description"
  | "contentType"
  | "contentMediaId"
  | "thumbnailMediaId"
  | "isPreview"
  | "isPublished"
> & {
  readingBody?: string;
  contentAttachments?: ReadonlyArray<{
    contentType: LessonContentKind;
    mediaId: string | null;
  }>;
};

export type LessonSaveResult =
  | {
      ok: true;
      /** The version to send with the next save of this lesson. */
      detailsVersion: number | undefined;
      /** Every kind's content, when a content attachment or reading text was saved. */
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
 * The one way a lesson is saved: attached/removed kind files first
 * (`PUT/DELETE .../contents/:kind`), then the lesson fields (including
 * `thumbnailMediaId`), then the document's reading text.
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
    const { lessonId, readingBody, contentAttachments, ...changes } = lesson;
    // Only a checked step moves the version: a file, or a picture alone,
    // is saved without the check and answers with the lesson's version now,
    // which may already hold someone else's save. Taking that one would let
    // the next step pass over it.
    let detailsVersion = base.detailsVersion;
    const pictureOnly = Object.entries(changes).every(
      ([field, value]) => value === undefined || field === "thumbnailMediaId",
    );
    let contents: LessonContent[] | undefined;
    try {
      for (const attachment of contentAttachments ?? []) {
        const response = await setContent.mutateAsync({
          courseId: targetCourseId,
          lessonId,
          contentType: attachment.contentType,
          payload:
            attachment.mediaId === null
              ? attachment.contentType === "document"
                ? { mediaId: null }
                : null
              : { mediaId: attachment.mediaId },
        });
        contents = response.contents;
      }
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
        if (!pictureOnly)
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
