import type { VideoEngineError } from "./errors";
import type {
  EngineLifecycleState,
  TimeRange,
  VideoAudioTrack,
  VideoQuality,
  VideoSource,
  VideoTextTrack,
} from "./types";

export interface VideoEngineSnapshot {
  lifecycle: EngineLifecycleState;
  source: VideoSource | null;
  paused: boolean;
  playing: boolean;
  /**
   * The browser refused to start the video without a press from the person
   * (its autoplay rules). Cleared once it plays or ends, by a pause and by a load.
   */
  playBlocked: boolean;
  buffering: boolean;
  /**
   * The streaming engine itself is holding playback for data: Shaka sets the
   * video's rate to 0 from under 0.5 s ahead until its rebuffering goal is
   * buffered, so the picture stops with data still at the playhead. Only an
   * engine that holds like this sets it; a native player leaves it false.
   */
  bufferingHold: boolean;
  /**
   * The key of a protected video was asked for a moment ago and has not
   * been answered yet. Only an engine that fetches keys itself sets it.
   */
  awaitingKey: boolean;
  /**
   * No frame of the loaded video has been drawn yet: from a load, or the
   * element being emptied under it, until the browser reports a frame of
   * it. Where frames are not reported (an old browser, sound only, playing
   * on another screen) it ends when the video plays on.
   */
  awaitingPicture: boolean;
  /**
   * The video should be playing and its playhead has stood still for half
   * a second, with the page in view: see `PlaybackFreezeDetector`.
   */
  frozen: boolean;
  seeking: boolean;
  ended: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
  playbackRate: number;
  buffered: readonly TimeRange[];
  seekable: readonly TimeRange[];
  autoQuality: boolean;
  selectedQualityId: string | null;
  selectedAudioTrackId: string | null;
  selectedTextTrackId: string | null;
  qualities: readonly VideoQuality[];
  audioTracks: readonly VideoAudioTrack[];
  textTracks: readonly VideoTextTrack[];
  error: VideoEngineError | null;
}

export function createInitialVideoEngineSnapshot(): VideoEngineSnapshot {
  return {
    lifecycle: "idle",
    source: null,
    paused: true,
    playing: false,
    playBlocked: false,
    buffering: false,
    bufferingHold: false,
    awaitingKey: false,
    awaitingPicture: false,
    frozen: false,
    seeking: false,
    ended: false,
    currentTime: 0,
    duration: 0,
    volume: 1,
    muted: false,
    playbackRate: 1,
    buffered: [],
    seekable: [],
    autoQuality: true,
    selectedQualityId: null,
    selectedAudioTrackId: null,
    selectedTextTrackId: null,
    qualities: [],
    audioTracks: [],
    textTracks: [],
    error: null,
  };
}

export function cloneVideoEngineSnapshot(
  snapshot: VideoEngineSnapshot,
): VideoEngineSnapshot {
  return {
    ...snapshot,
    buffered: snapshot.buffered.map((range) => ({ ...range })),
    seekable: snapshot.seekable.map((range) => ({ ...range })),
    qualities: snapshot.qualities.map((quality) => ({ ...quality })),
    audioTracks: snapshot.audioTracks.map((track) => ({
      ...track,
      roles: [...track.roles],
    })),
    textTracks: snapshot.textTracks.map((track) => ({
      ...track,
      roles: [...track.roles],
    })),
  };
}
