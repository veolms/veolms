/**
 * The second a lesson was asked to open at: a place found by the search, or
 * `?t=<seconds>` in the lesson's address. It wins over the place the learner
 * left the lesson at, once: the lesson's load takes it, and from then on the
 * learner's own place counts again, also after a reload.
 */
let asked: { mediaKey: string; seconds: number } | null = null;
const listeners = new Set<() => void>();

export function getLessonMediaKey(
  courseKey: string,
  lessonNumber: number,
): string {
  return `${courseKey}-lesson-${lessonNumber}`;
}

export function askLessonStart(mediaKey: string, seconds: number): void {
  asked = { mediaKey, seconds };
  for (const listener of listeners) listener();
}

/** Null when none was asked, or the video is known to end before it. */
export function readAskedLessonStart(
  mediaKey: string | undefined,
  duration?: number,
): number | null {
  if (!asked || asked.mediaKey !== mediaKey) return null;
  return duration && asked.seconds >= duration ? null : asked.seconds;
}

export function takeAskedLessonStart(
  mediaKey: string,
  duration?: number,
): number | null {
  const seconds = readAskedLessonStart(mediaKey, duration);
  if (asked?.mediaKey === mediaKey) asked = null;
  return seconds;
}

/** Another lesson is open: a start asked for one that never loaded is over. */
export function forgetAskedStartOfOtherLessons(mediaKey: string): void {
  if (asked?.mediaKey !== mediaKey) asked = null;
}

/** For the lesson already playing: it has no load to take the start. */
export function onLessonStartAsked(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
