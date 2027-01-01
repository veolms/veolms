/**
 * Lessons whose video upload is in progress, picked or not yet attached.
 *
 * The curriculum drops the editor of a lesson card it no longer needs
 * (only the last few opened stay mounted). Closing one of these would
 * abort the upload without a word, so the curriculum asks here first.
 *
 * Two sources feed it: the uploader says its lesson has a file to protect
 * (`active`), and the upload keeper says it holds an upload for a lesson
 * (`kept`, see lessonVideoUploadKeeper.ts). The keeper's uploads keep
 * running when the card is gone; the tab must not reload under them.
 */
const active = new Set<string>();
const kept = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;

function changed() {
  version += 1;
  for (const listener of listeners) listener();
}

/** The video uploader says whether its lesson has an upload to protect. */
export function setLessonVideoUploadActive(lessonId: string, on: boolean) {
  if (on === active.has(lessonId)) return;
  if (on) active.add(lessonId);
  else active.delete(lessonId);
  changed();
}

/** The upload keeper says whether it still has work for a lesson. */
export function setKeptVideoUploadActive(lessonId: string, on: boolean) {
  if (on === kept.has(lessonId)) return;
  if (on) kept.add(lessonId);
  else kept.delete(lessonId);
  changed();
}

/** Whether any of these lessons (any lesson when left out) is uploading. */
export function hasActiveLessonVideoUpload(lessonIds?: readonly string[]) {
  if (!lessonIds) return active.size > 0 || kept.size > 0;
  return lessonIds.some(
    (lessonId) => active.has(lessonId) || kept.has(lessonId),
  );
}

let newBuildWaiting = false;

/** A new build was found while uploads ran: the tray says to reload later. */
export function noteNewBuildWaiting() {
  if (newBuildWaiting) return;
  newBuildWaiting = true;
  changed();
}

export function isNewBuildWaiting() {
  return newBuildWaiting;
}

/** For `useSyncExternalStore`: tells when the answer above may differ. */
export function subscribeLessonVideoUploads(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getLessonVideoUploadsVersion() {
  return version;
}
