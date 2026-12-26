/** The words the Downloads pages make from what is kept on the device. */

import type { OfflineLesson } from "@veolms/web-core";

export function formatDeviceBytes(bytes: number): string {
  const megabytes = bytes / (1024 * 1024);
  if (megabytes >= 1024) return `${(megabytes / 1024).toFixed(1)} GB`;
  if (megabytes > 0 && megabytes < 10) return `${megabytes.toFixed(1)} MB`;
  return `${Math.round(megabytes)} MB`;
}

export const totalBytes = (copies: readonly OfflineLesson[]) =>
  copies.reduce((sum, copy) => sum + copy.bytes, 0);

export const isFetching = (copy: OfflineLesson) =>
  copy.state === "downloading" || copy.state === "waiting";

export const formatPercent = (progress: number) =>
  `${Math.round(Math.max(0, Math.min(1, progress)) * 100)}%`;

export const lessonWord = (count: number) =>
  count === 1 ? "lesson" : "lessons";

export const readyCount = (copies: readonly OfflineLesson[]) =>
  copies.filter((copy) => copy.state === "ready").length;

/** A course card's line: what is here, or how far the fetching is. */
export function describeCourseCopies(
  copies: readonly OfflineLesson[],
  totalLessons: number,
): string {
  const fetching = copies.filter(isFetching);
  if (fetching.length) {
    const progress =
      fetching.reduce((sum, copy) => sum + copy.progress, 0) / fetching.length;
    return `Downloading · ${formatPercent(progress)}`;
  }
  return `${readyCount(copies)} of ${totalLessons} ${lessonWord(totalLessons)} · ${formatDeviceBytes(totalBytes(copies))}`;
}

/** The line shown without the internet, by what can still be watched. */
export function offlineNotice(copies: readonly OfflineLesson[]): string {
  if (copies.some((copy) => copy.playable)) {
    return "No internet. Your downloaded lessons still play.";
  }
  return copies.length
    ? "No internet. Connect to finish or renew your downloads."
    : "No internet. Connect to download lessons.";
}

export const errorText = (error: unknown) =>
  error instanceof Error && error.message
    ? error.message
    : "That didn't work. Please try again.";
