import { useCallback, useState } from "react";
import { MEDIA_MAX_SIZES } from "@veolms/contracts";

import { mediaService } from "../../../services/media";
import { useUpdateCourseLesson } from "../../../services/courses";
import { waitForCourseThumbnailCdnUrl } from "../../courseMedia";
import { getThumbnailUploadErrorMessage } from "../basicsState";

/** Why a file cannot be a lesson's picture, or null when it can. */
export function lessonThumbnailFileProblem(file: File): string | null {
  if (!file.type.toLowerCase().startsWith("image/")) {
    return "Please choose an image file for the thumbnail.";
  }
  if (file.size <= 0) return "The selected thumbnail is empty.";
  if (file.size > MEDIA_MAX_SIZES.image) {
    return "Thumbnail images must be 10 MB or smaller.";
  }
  return null;
}

/**
 * A lesson's own picture in the course editor: uploaded as a public image
 * (like the course picture), waited for until its CDN copy exists, then
 * saved on the lesson at once, apart from the lesson's other unsaved
 * changes. Removing it saves `null`, which brings back the video's frame.
 */
export function useLessonThumbnail(courseId: string | null) {
  const updateLesson = useUpdateCourseLesson();
  // What this page saved last, per lesson, until the editor's data shows it.
  const [saved, setSaved] = useState<ReadonlyMap<string, string | null>>(
    () => new Map(),
  );
  const [busyLessonId, setBusyLessonId] = useState<string | null>(null);
  const [error, setError] = useState<{
    lessonId: string;
    message: string;
  } | null>(null);

  const save = useCallback(
    async (lessonId: string, thumbnailMediaId: string | null) => {
      if (!courseId)
        throw new Error("Save the course before adding a thumbnail.");
      await updateLesson.mutateAsync({
        courseId,
        lessonId,
        payload: { thumbnailMediaId },
      });
      setSaved((previous) => new Map(previous).set(lessonId, thumbnailMediaId));
    },
    [courseId, updateLesson],
  );

  const run = useCallback(
    async (lessonId: string, work: () => Promise<void>) => {
      if (busyLessonId) return;
      setBusyLessonId(lessonId);
      setError(null);
      try {
        await work();
      } catch (caught) {
        setError({ lessonId, message: getThumbnailUploadErrorMessage(caught) });
      } finally {
        setBusyLessonId(null);
      }
    },
    [busyLessonId],
  );

  const upload = useCallback(
    (lessonId: string, file: File) =>
      run(lessonId, async () => {
        const problem = lessonThumbnailFileProblem(file);
        if (problem) throw new Error(problem);
        const presigned = await mediaService.presignMediaUpload({
          filename: file.name,
          contentType: file.type,
          fileSize: file.size,
          type: "image",
          visibility: "public",
        });
        await mediaService.uploadFileToPresignedUrl(presigned.uploadUrl, file);
        await mediaService.confirmUpload(presigned.mediaAssetId);
        await waitForCourseThumbnailCdnUrl(presigned.mediaAssetId);
        await save(lessonId, presigned.mediaAssetId);
      }),
    [run, save],
  );

  const remove = useCallback(
    (lessonId: string) => run(lessonId, () => save(lessonId, null)),
    [run, save],
  );

  /** The lesson's picture as this page knows it. */
  const thumbnailIdOf = useCallback(
    (lesson: { id: string; thumbnailMediaId?: string | null }) =>
      saved.has(lesson.id)
        ? (saved.get(lesson.id) ?? null)
        : (lesson.thumbnailMediaId ?? null),
    [saved],
  );

  return {
    upload,
    remove,
    thumbnailIdOf,
    busyLessonId,
    errorOf: (lessonId: string) =>
      error?.lessonId === lessonId ? error.message : null,
  };
}
