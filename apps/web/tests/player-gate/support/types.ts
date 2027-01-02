/**
 * What one run of a case records. Everything here is plain data, so the
 * reading of a run (analysis.ts, limits.ts) can be unit-tested without a
 * browser.
 *
 * Times named `w` are wall-clock milliseconds (Date.now() of the machine
 * that ran the browser).
 */

/** One reading of the page, taken about ten times a second. */
export interface Sample {
  w: number;
  /** Counts up with every page load in the run (1 = the first). */
  doc: number;
  /** Path of the page, without query string. */
  path: string;
  /** The player is on the page. */
  root: boolean;
  /** The main video element is on the page (never the hidden spare one). */
  video: boolean;
  /** Number the collector gave that video element. */
  id?: number;
  /** Playhead, in seconds. */
  ct?: number;
  /** HTMLMediaElement.readyState. */
  rs?: number;
  paused?: boolean;
  seeking?: boolean;
  ended?: boolean;
  /** Length of the lesson, in seconds. */
  duration?: number;
  rate?: number;
  /** Height of the picture on screen. */
  h?: number;
  /** The video element is hidden by style. */
  hidden?: boolean;
  /** The player's loader is on screen. */
  loader?: boolean;
  /** The page shows its own "lesson is opening" cover. */
  opening?: boolean;
  /** Seconds buffered ahead of the playhead. */
  ahead?: number;
  /** Frames drawn so far on this element (requestVideoFrameCallback). */
  frames?: number;
  /** Frames decoded / dropped so far (getVideoPlaybackQuality). */
  decoded?: number;
  dropped?: number;
  /** The tab is visible. */
  visible?: boolean;
  /**
   * Which lesson file this video element has loaded: a number made from
   * its address (see TrackReading.asset), read with every reading.
   */
  file?: number;
  /** The sound: off by the mute switch, and its volume (0 to 1). */
  muted?: boolean;
  volume?: number;
  /** Bytes of sound decoded so far on this element (Chromium). */
  audioBytes?: number;
  /**
   * Media time of the latest frame drawn, in seconds. Behind the playhead
   * (which follows the sound) by more than a moment: picture and sound are
   * apart.
   */
  frameT?: number;
  /** The player's error message is on the page, with a size. */
  error?: boolean;
  /** ... and something else lies over its middle. */
  errorCovered?: boolean;
  /**
   * The lesson page's own notice stands in the player's place, with a
   * heading and a size: its kind ("access", "login", "retry", "notice").
   * It is what a refused lesson shows.
   */
  notice?: string;
  /** About once a second: what the player library says it plays. */
  track?: TrackReading;
}

export interface TrackReading {
  /** Height of the track the player chose (can be ahead of the picture). */
  height: number;
  /** The highest height the lesson offers. */
  top: number;
  /** Start of the codec string, e.g. "av01" or "avc1". */
  codec: string;
  /** Auto quality is on. */
  auto: boolean;
  /** The player's own estimate of the line, bit/s. */
  estimate: number;
  /** "DASH" or "HLS". */
  manifest: string;
  /**
   * Which lesson file the player has loaded: a number made from its
   * address (without query and token), never the address. The same file
   * gives the same number, in every page load.
   */
  asset?: number;
}

/** Something that happened in the page. */
export interface PageEvent {
  w: number;
  doc: number;
  kind:
    | "doc"
    | "media"
    | "mark"
    | "loader"
    | "route"
    | "first-frame"
    | "player-error";
  /** Media event name, mark name (without "veo:"), or path. */
  name: string;
  /** Video element number, for media events. */
  id?: number;
  /** The event came from the hidden spare element. */
  standby?: boolean;
  ct?: number;
  /** Mark detail, loader state, ... */
  detail?: unknown;
}

/** A request for a lesson file, a page or the player library. */
export interface RecordedRequest {
  w: number;
  kind: "document" | "manifest" | "init" | "segment" | "key" | "library";
  host: string;
  /** Path only. The query string is never kept: it carries the token. */
  path: string;
  method: string;
  /** The request carried a playback token. */
  hasToken: boolean;
  status?: number;
  /** Text of a failed request ("net::ERR_..."); cancelled ones are left out. */
  failure?: string;
}

/** Something the test itself did, so the reading can tell it from a fault. */
export interface TestAction {
  w: number;
  kind:
    | "seek"
    | "lesson-change"
    | "play"
    | "pause"
    | "quality"
    | "line-cut"
    | "line-back"
    | "note";
  detail?: string;
}

/** Chrome's own media log (Chromium only). */
export interface DecoderReading {
  w: number;
  /** e.g. "Dav1dVideoDecoder", "D3D11VideoDecoder". */
  name: string;
  /** A hardware decoder. */
  platform?: boolean;
}

/** What a screenshot of the player area showed (see png.ts). */
export interface Look {
  /**
   * When the screenshot was asked for: what it shows was on screen then or
   * later, never before.
   */
  w: number;
  /** How long taking it took, in milliseconds: it was taken in that time after `w`. */
  ms?: number;
  green: number;
  blue: number;
  dark: number;
  /**
   * The lesson time the picture showed, in seconds within the pattern's
   * stretch of eight (png.ts: patternSeconds). Missing: no picture of the
   * local lesson.
   */
  t?: number;
}

export interface Recording {
  samples: Sample[];
  /** Screenshots of the player, where a case asked for them. */
  looks?: Look[];
  events: PageEvent[];
  requests: RecordedRequest[];
  actions: TestAction[];
  decoders: DecoderReading[];
  /** Console errors and uncaught page errors, shortened. */
  errors: string[];
}

export const emptyRecording = (): Recording => ({
  samples: [],
  events: [],
  requests: [],
  actions: [],
  decoders: [],
  errors: [],
});

/** The numbers one case reports. `null` = could not be measured. */
export type Metrics = Record<string, number | null>;
