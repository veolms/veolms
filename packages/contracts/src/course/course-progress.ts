/**
 * A course's progress as the whole number shown everywhere, to learners and
 * to staff. Rounded down, so 100 only when the course is really complete,
 * and 1 as soon as there is any progress, so a little never reads as 0.
 * Only for showing: what is stored and summed stays exact.
 */
export function wholeCourseProgress(percent: number): number {
  if (!Number.isFinite(percent) || percent <= 0) return 0;
  return percent >= 100 ? 100 : Math.max(1, Math.floor(percent));
}
