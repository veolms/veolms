/**
 * The pass mark that applies to an attempt: the one it was graded by, or the
 * assignment's current one while it has none (not graded yet, or graded
 * before the mark was kept). Keeps a result's pass mark in step with its
 * `passed` after the teacher changes the assignment.
 */
export function passMarkOf(
  attempt: { pass_percentage?: number | string | null },
  assignment: { pass_percentage: number | string },
) {
  return Number(attempt.pass_percentage ?? assignment.pass_percentage);
}
