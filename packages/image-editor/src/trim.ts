/** A video's trim: which part is kept, and whether its sound is. */

export interface VideoEdits {
  /** Seconds into the original; null starts at its beginning. */
  start: number | null;
  /** Seconds into the original; null runs to its end. */
  end: number | null;
  muted: boolean;
}

export const NO_VIDEO_EDITS: VideoEdits = {
  start: null,
  end: null,
  muted: false,
};

/** The shortest part that can be kept. */
export const MIN_CLIP_SECONDS = 1;

export function hasVideoEdits(edits: VideoEdits | null | undefined): boolean {
  return Boolean(
    edits && (edits.start !== null || edits.end !== null || edits.muted),
  );
}

export function clipRange(edits: VideoEdits, duration: number) {
  const start = Math.max(0, Math.min(edits.start ?? 0, duration));
  const end = Math.max(start, Math.min(edits.end ?? duration, duration));
  return { start, end, length: end - start };
}

/**
 * One end moved to `seconds`: never past the other, never off the video.
 * An end put back where the video's own is means it isn't trimmed.
 */
export function moveClipEnd(
  edits: VideoEdits,
  which: "start" | "end",
  seconds: number,
  duration: number,
): VideoEdits {
  const { start, end } = clipRange(edits, duration);
  const shortest = Math.min(MIN_CLIP_SECONDS, duration);
  if (which === "start") {
    const next = Math.max(0, Math.min(seconds, end - shortest));
    return { ...edits, start: next < 0.05 ? null : next };
  }
  const next = Math.min(duration, Math.max(seconds, start + shortest));
  return { ...edits, end: next > duration - 0.05 ? null : next };
}
