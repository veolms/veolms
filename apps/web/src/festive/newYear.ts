/** The year being welcomed when an admin sets none: the next, until it comes. */
export function comingYear(now = new Date()): number {
  return now.getFullYear() + (now.getMonth() >= 6 ? 1 : 0);
}
