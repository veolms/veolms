import { wholeCourseProgress } from "@veolms/contracts";

/**
 * A course's progress as it is shown everywhere: a whole number, rounded
 * down, 1% from the first progress and 100% only for a finished course
 * (`wholeCourseProgress`). The bar beside it may stay exact.
 */
export function formatCourseProgress(percent: number): string {
  return `${wholeCourseProgress(percent)}%`;
}

/**
 * A course's progress held to two decimals, for sums worked out here and
 * for the bar. Cut off, not rounded, so the whole number shown from it is
 * the one of the exact figure; and never 0 once there is any progress.
 */
export function roundCourseProgress(percent: number): number {
  if (!Number.isFinite(percent) || percent <= 0) return 0;
  if (percent >= 100) return 100;
  return Math.max(0.01, Math.floor(percent * 100) / 100);
}
