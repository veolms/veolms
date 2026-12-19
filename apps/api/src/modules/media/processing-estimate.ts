/**
 * How long a video still being processed has left, for the learner who opened
 * it too early: the time the job has taken so far, scaled by how much is
 * left. Null when there is nothing to go by (not started, no progress yet,
 * or already past the end), so the page says "a few minutes" instead of a
 * made-up number.
 */
export function estimateProcessingSecondsLeft(job: {
  status: string;
  progressPercent: number;
  startedAt: Date | null;
  now: Date;
}): number | null {
  const { progressPercent: percent, startedAt } = job;
  if (job.status !== "processing" || !startedAt) return null;
  if (!(percent >= 1 && percent < 100)) return null;
  const elapsedSeconds = (job.now.getTime() - startedAt.getTime()) / 1000;
  if (!(elapsedSeconds > 0)) return null;
  return Math.max(10, Math.round((elapsedSeconds * (100 - percent)) / percent));
}
