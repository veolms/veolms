/**
 * Lessons whose notes editor holds changes that are not saved.
 *
 * The notes editor lives inside the course studio, which can close it
 * without changing the address: going back to the lesson list, opening
 * another lesson, moving to another step. The editor's own leave guard
 * only sees the address and the tab, so the studio asks here before any of
 * those, and the notes are not lost without a word.
 *
 * Kept outside the editor (which loads on demand) so the studio can ask
 * without loading it.
 */
const unsaved = new Set<string>();
const listeners = new Set<() => void>();

const notify = () => {
  for (const listener of listeners) listener();
};

/** Called whenever a lesson's notes become saved or unsaved. */
export function subscribeToUnsavedLessonNotes(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const LEAVE_UNSAVED_NOTES =
  "These notes have changes that are not saved. Leave anyway?";

/** The notes editor says whether its lesson's notes are saved. */
export function setLessonNotesUnsaved(lessonId: string, dirty: boolean) {
  if (dirty === unsaved.has(lessonId)) return;
  if (dirty) unsaved.add(lessonId);
  else unsaved.delete(lessonId);
  notify();
}

/** Whether any of these lessons (any lesson when left out) has unsaved notes. */
export function hasUnsavedLessonNotes(lessonIds?: readonly string[]) {
  if (!lessonIds) return unsaved.size > 0;
  return lessonIds.some((lessonId) => unsaved.has(lessonId));
}

/**
 * True when nothing unsaved would be lost, or the owner chose to leave.
 * When they leave, those notes no longer count as unsaved.
 */
export function confirmLeavingLessonNotes(lessonIds?: readonly string[]) {
  if (!hasUnsavedLessonNotes(lessonIds)) return true;
  if (!window.confirm(LEAVE_UNSAVED_NOTES)) return false;
  for (const lessonId of lessonIds ?? [...unsaved]) unsaved.delete(lessonId);
  notify();
  return true;
}
