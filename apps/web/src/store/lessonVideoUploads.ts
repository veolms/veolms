/**
 * Lessons whose video upload is in progress, picked or not yet attached.
 *
 * The curriculum drops the editor of a lesson card it no longer needs
 * (only the last few opened stay mounted). Closing one of these would
 * abort the upload without a word, so the curriculum asks here first.
 */
const active = new Set<string>();

/** The video uploader says whether its lesson has an upload to protect. */
export function setLessonVideoUploadActive(lessonId: string, on: boolean) {
  if (on) active.add(lessonId);
  else active.delete(lessonId);
}

/** Whether any of these lessons (any lesson when left out) is uploading. */
export function hasActiveLessonVideoUpload(lessonIds?: readonly string[]) {
  if (!lessonIds) return active.size > 0;
  return lessonIds.some((lessonId) => active.has(lessonId));
}
