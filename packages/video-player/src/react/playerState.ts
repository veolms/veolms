import type { Chapter } from "../chapters/chapterTypes";
import type { VideoEngineSnapshot } from "../core/snapshot";
import type { VideoEngineCapabilities } from "../core/types";
import type { StoryboardFrame } from "../storyboard/storyboardTypes";
import type { TimelineMarker } from "../timeline/timelineMath";

export type PlayerSettingsView =
  | "closed"
  | "main"
  | "quality"
  | "playback-rate"
  | "captions"
  | "captions-options"
  | "audio"
  | "theme"
  | "advanced";

export const MIN_PLAYER_BRIGHTNESS = 0.1;
export const MAX_PLAYER_BRIGHTNESS = 1;

export interface PlayerHudOptions {
  /** The second, smaller line of a `playback-notice`. */
  detail?: string;
  direction?: -1 | 1;
  /** The volume or brightness shown by a HUD pill, from 0 to 1. */
  level?: number;
  variant?:
    | "default"
    | "keyboard-seek"
    | "mobile-seek"
    | "outside-speed"
    | "playback-notice"
    | "playback-rate"
    | "swipe-brightness"
    | "swipe-volume"
    | "temporary-speed"
    | "volume";
}

export interface PlayerHudMessage extends PlayerHudOptions {
  id: number;
  text: string;
}

/**
 * Said over a fast video that keeps standing still although it has plenty
 * downloaded (`playbackstrain`): the speed it happens at, and a slower one
 * to offer.
 */
export interface PlayerStrainNotice {
  rate: number;
  suggestedRate: number;
  /**
   * "device": it stopped with plenty downloaded; "loading": with nothing
   * left ahead (the connection, or a processor too slow to keep fetching).
   */
  cause: "device" | "loading";
}

export interface PlayerZoomState {
  scale: number;
  panX: number;
  panY: number;
  gestureActive: boolean;
  feedbackVisible: boolean;
  transitioning: boolean;
  /**
   * Where the last gesture snapped the picture: to fill the player, or back
   * to its original size. Said over the picture while the zoom feedback is
   * shown.
   */
  snap: "fill" | "original" | null;
  /**
   * The zoom at which the picture fills the player.
   * shortcut: as of the last gesture, so a resize while zoomed (full screen,
   * a turned phone) is stale until the next one; measure on resize if seen.
   */
  fillScale: number;
}

export interface PlayerUiState {
  controlsVisible: boolean;
  controlsLocked: boolean;
  /** Locked against stray touches: no controls until it is unlocked. */
  screenLocked: boolean;
  temporarySpeedBoost: boolean;
  settingsView: PlayerSettingsView;
  scrubbing: boolean;
  previewTime: number | null;
  /**
   * Set while a drag (or the seek it ended with) is on a part of the video
   * not downloaded yet: the storyboard frame for this time is drawn over
   * the whole video in place of the real one.
   */
  scrubFrameTime: number | null;
  /** A still of the lesson being opened, until its first picture. */
  startStill: StoryboardFrame | null;
  fullscreen: boolean;
  pictureInPicture: boolean;
  theater: boolean;
  hud: PlayerHudMessage | null;
  brightness: number;
  /**
   * The phone's media volume (0 to 1) while the page lets the player use it
   * (`systemVolume` on the player), or null. Set, it is the volume shown and
   * changed by the person's controls; the element's own volume then stays a
   * gain the page may lower for a moment (a fade), resting at 1.
   */
  systemVolume: number | null;
  strainNotice: PlayerStrainNotice | null;
  /** The picked quality the device does not keep up with (`pickedqualitystrain`). */
  qualityNotice: { height: number } | null;
  zoom: PlayerZoomState;
  /**
   * Whether the brightness is the screen's (`systemBrightness` on the
   * player, inside a native app). Then the screen itself dims and the
   * player draws no scrim of its own.
   */
  systemBrightness: boolean;
}

export interface PlayerSnapshot {
  media: VideoEngineSnapshot;
  capabilities: VideoEngineCapabilities;
  ui: PlayerUiState;
  chapters: readonly Chapter[];
  activeChapterId: string | null;
  storyboard: readonly StoryboardFrame[];
  markers: readonly TimelineMarker[];
}

export function createInitialPlayerUiState(): PlayerUiState {
  return {
    controlsVisible: true,
    controlsLocked: false,
    screenLocked: false,
    temporarySpeedBoost: false,
    settingsView: "closed",
    scrubbing: false,
    previewTime: null,
    scrubFrameTime: null,
    startStill: null,
    fullscreen: false,
    pictureInPicture: false,
    theater: false,
    hud: null,
    brightness: MAX_PLAYER_BRIGHTNESS,
    systemVolume: null,
    strainNotice: null,
    qualityNotice: null,
    zoom: createInitialPlayerZoomState(),
    systemBrightness: false,
  };
}

export function createInitialPlayerZoomState(): PlayerZoomState {
  return {
    scale: 1,
    panX: 0,
    panY: 0,
    gestureActive: false,
    feedbackVisible: false,
    transitioning: false,
    snap: null,
    fillScale: 1,
  };
}
