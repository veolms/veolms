import type { TimeRange } from "./types.ts";

/** Ranges told of each track: the ones nearest the playhead. */
const MAX_RANGES = 5;
/** A track with less than this left at the playhead has run dry. */
const DRY_SECONDS = 0.5;

/**
 * What sound and picture each have loaded, and which of the two ran out. In
 * this shape a playback incident carries it: each range is [start, end].
 */
export interface TrackBuffers {
  audioRanges: [number, number][];
  videoRanges: [number, number][];
  /** Left out where neither ran out, or a track has nothing to compare. */
  dryTrack?: "audio" | "video" | "both";
}

/** Seconds a track has loaded from `time` on, without a gap. */
export function bufferedAhead(
  ranges: readonly TimeRange[],
  time: number,
): number {
  const range = ranges.find(
    (candidate) => candidate.start <= time + 0.1 && candidate.end > time,
  );
  return range ? range.end - time : 0;
}

function nearest(
  ranges: readonly TimeRange[],
  time: number,
): [number, number][] {
  const distance = ({ start, end }: TimeRange) =>
    Math.max(start - time, time - end, 0);
  const round = (value: number) => Math.round(value * 100) / 100;
  return [...ranges]
    .sort((a, b) => distance(a) - distance(b))
    .slice(0, MAX_RANGES)
    .sort((a, b) => a.start - b.start)
    .map(({ start, end }) => [round(start), round(end)]);
}

export function readTrackBuffers(
  audio: readonly TimeRange[],
  video: readonly TimeRange[],
  time: number,
): TrackBuffers {
  const audioDry = bufferedAhead(audio, time) < DRY_SECONDS;
  const videoDry = bufferedAhead(video, time) < DRY_SECONDS;
  // A lesson with one track only looks like one whose other track is empty.
  const comparable = audio.length > 0 && video.length > 0;
  const dryTrack = audioDry && videoDry ? "both" : audioDry ? "audio" : "video";
  return {
    audioRanges: nearest(audio, time),
    videoRanges: nearest(video, time),
    ...(comparable && (audioDry || videoDry) ? { dryTrack } : {}),
  };
}
