import {
  isLoaderUp,
  useLoaderVisible,
  useTapToPlay,
  usePlayerController,
  isPlaybackStalled,
  FullscreenButton,
  PlayerIconButton,
  PlayButton,
  SettingsMenu,
  TimeDisplay,
  Timeline,
  VolumeControl,
  ZoomLevelIndicator,
  getPlayerThemeStyle,
  isPageFullscreenTurned,
  PAGE_FULLSCREEN_CHANGE_EVENT,
  useChapters,
  usePlayerMobileInteraction,
  usePlayerState,
  usePlayerTheme,
  type PlayerThemeAutoplay,
  type SettingsMenuSection,
  type SettingsMenuToggle,
  type VideoQuality,
} from "@veolms/video-player";
import { CaretDownIcon as CaretDown } from "@phosphor-icons/react/CaretDown";
import { CaretRightIcon as CaretRight } from "@phosphor-icons/react/CaretRight";
import { FileVideoIcon as FileVideo } from "@phosphor-icons/react/FileVideo";
import { QueueIcon as Queue } from "@phosphor-icons/react/Queue";
import { TerminalWindowIcon as TerminalWindow } from "@phosphor-icons/react/TerminalWindow";
import {
  startTransition,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEventHandler,
  type PointerEventHandler,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  LEARNING_PLAYER_MINIMIZE_LABEL,
  LEARNING_PLAYER_MINIMIZE_SHORTCUT,
  LEARNING_PLAYER_MINIMIZE_TITLE,
  lessonNavigationLabel,
} from "./learningPlayerShortcuts";
import { FULLSCREEN_LESSONS_SIZED_CLASS } from "../fullscreenLessonsDrag";
import {
  COURSE_CONTENT_SHORTCUT_ARIA,
  getRightPanelShortcutLabel,
  isEditingShortcutTarget,
} from "../../keyboardShortcuts";
import { useShortcutPlatform } from "../../useShortcutPlatform";
import { useBackDismiss } from "../../navigation/useBackDismiss";
import { ScreenLock } from "../../components/video/ScreenLock";
import { usePhone } from "../../components/video/usePhone";
import {
  layoutQuery,
  layoutQueryMatches,
  watchLayoutQuery,
} from "../../shell/phoneVideoFullscreenHold";
import { cn } from "../../lib/utils";
import { getPhoneLessonDrawerCollapsedSnapPoint } from "../useLessonDrawerHeroControl";
import {
  LessonChaptersSheetMenu,
  LessonChaptersToggleButton,
} from "./chapters/LessonChaptersControl";
import { LessonChaptersPanel } from "./chapters/LessonChaptersPanel";
import { LessonVolumePill } from "./LessonVolumePill";
import {
  updateLearningPreferences,
  type HideablePlayerControl,
  type LearningPreferences,
} from "../../settings/settingsPreferences";
import {
  MINI_PLAYER_THEME,
  previewPlayerTheme,
  usePlayerLayoutPreferences,
  type PlayerLayoutPreferences,
} from "./useLearningPlayerTheme";

/**
 * The quality picked in the player is where every video starts from now on
 * (and what a lesson is preloaded at): see `learningHlsStreaming`.
 */
function rememberQualityChoice(quality: VideoQuality | null): void {
  updateLearningPreferences({
    videoQuality: quality?.height ? String(quality.height) : "auto",
  });
}

/** The theme picked in the player's settings menu, as Settings stores it. */
function rememberThemeChoice(playerThemeChoice: string): void {
  updateLearningPreferences({ playerThemeChoice });
}

export const PLAYER_SURFACE_CLASS =
  "bg-(--video-player-control-surface) text-(--video-player-control-text) shadow-(--video-player-control-shadow)";
export const PLAYER_INNER_CONTROL_CLASS =
  "!rounded-full !bg-transparent transition-colors duration-150 ease-out hover:!bg-(--video-player-control-surface-hover) active:!bg-(--video-player-control-surface-active) focus-visible:!bg-(--video-player-control-surface-hover) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--video-player-control-text)";
const PLAYER_ICON_PILL_CLASS =
  "!h-8 !w-auto !rounded-full !bg-transparent !px-2 !shadow-none drop-shadow-none transition-colors duration-150 ease-out hover:!bg-transparent active:!bg-(--video-player-control-surface-active) focus-visible:!bg-transparent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--video-player-control-text) sm:!h-9 sm:!bg-transparent sm:!px-3 sm:hover:!bg-(--video-player-control-surface-hover) sm:active:!bg-(--video-player-control-surface-active) sm:focus-visible:!bg-(--video-player-control-surface-hover)";
export const MOBILE_INVISIBLE_HIT_SURFACE_CLASS =
  "[&&&]:!bg-transparent [&&&:hover]:!bg-transparent [&&&:active]:!bg-transparent [&&&:focus-visible]:!bg-transparent [&&&[aria-pressed=true]]:!bg-transparent";
const LANDSCAPE_ORIENTATION_QUERY = "(orientation: landscape)";

/**
 * Whether the screen is sideways, or the player is turned sideways on an
 * upright phone (a page full screen on an iPhone, see pageFullscreen.ts in
 * the video player). A turn is applied as a transition: the controls'
 * landscape layout reaches the lesson page, whose re-render took over a
 * second on a phone in development, and an urgent update kept the phone from
 * drawing the turned screen meanwhile (it stayed black). As a transition the
 * turned video is drawn first and the layout follows.
 */
function useLandscapeOrientation(): boolean {
  const [landscape, setLandscape] = useState(false);
  useEffect(() => {
    const media = window.matchMedia(LANDSCAPE_ORIENTATION_QUERY);
    const read = () => media.matches || isPageFullscreenTurned();
    setLandscape(read());
    const sync = () => startTransition(() => setLandscape(read()));
    media.addEventListener("change", sync);
    document.addEventListener(PAGE_FULLSCREEN_CHANGE_EVENT, sync);
    return () => {
      media.removeEventListener("change", sync);
      document.removeEventListener(PAGE_FULLSCREEN_CHANGE_EVENT, sync);
    };
  }, []);
  return landscape;
}

// A player turned sideways on an upright phone (a page full screen, see
// pageFullscreen.ts in the video player) is laid out as on a sideways phone,
// but the screen is still narrow, so the `sm:` placements of a sideways phone
// are repeated for it: the timeline 44px up, the corner controls 64px up.
// A phone full screen upright (a portrait chat video) takes the same
// placements: with the timeline centred on the bottom edge, half of it was
// off the screen.
const QUARTER_TURN_TIMELINE_CLASS =
  "[[data-player-quarter-turn]_&]:!bottom-11 [[data-player-quarter-turn]_&]:!translate-y-0";
const QUARTER_TURN_CORNER_CLASS = "[[data-player-quarter-turn]_&]:!bottom-16";

// Full screen on a phone: the controls reach out to the screen's sides, as
// YouTube's do, wherever the picture is (zoomed to fill or not; they used to
// keep to a 16:9 box in the middle and looked adrift once the picture
// filled the screen). Kept clear of the rounded corners and a camera cut-out,
// and of the notch of a page turned a quarter, whose sides are the phone's
// top and bottom.
const FULLSCREEN_EDGE_CLASS =
  "[--player-fullscreen-edge:max(2rem,env(safe-area-inset-left),env(safe-area-inset-right),env(safe-area-inset-top),env(safe-area-inset-bottom))]";
const MOBILE_FULLSCREEN_FRAME_CLASS = `inset-y-0 left-(--player-fullscreen-edge) right-(--player-fullscreen-edge) ${FULLSCREEN_EDGE_CLASS}`;

// Matches Tailwind's `sm` breakpoint. Settings and autoplay are rendered in
// exactly one place, so their desktop position is decided in JS, not CSS.
const WIDE_VIEWPORT_QUERY = "(min-width: 40rem)";

// Held while a phone plays a video full screen sideways (see
// phoneVideoFullscreenHold): a phone never takes the desktop layout, and
// re-rendering the controls for nothing held up the turn.
const subscribeToWideViewport = (onStoreChange: () => void) =>
  watchLayoutQuery(layoutQuery(WIDE_VIEWPORT_QUERY), onStoreChange);

const getWideViewportSnapshot = () =>
  layoutQueryMatches(layoutQuery(WIDE_VIEWPORT_QUERY));

const getWideViewportServerSnapshot = () => false;

const subscribeToNothing = () => () => {};
const getHydratedSnapshot = () => true;
const getHydratedServerSnapshot = () => false;

// The prerendered page, and the render that hydrates it, take the viewport
// as narrow, which put the actions pill in the top corner until React took
// over and moved it down. So that first frame draws the pill in both of its
// places and a container query on the control frame shows the one the
// measured layout then keeps: the bottom row while everything fits there
// (stage 0 of measureDesktopEndControlsStage), the top corner otherwise.
// 607px is that stage-0 sum on a lesson page with the time at "0:00 /
// 0:00", as it reads until the video loads: the start pills 299 (42, 84,
// 42 and 107 with their gaps), Lessons 104, the pill with fullscreen 168,
// gaps and insets 36.
const STATIC_ACTIONS_BOTTOM_CLASS =
  "hidden @min-[607px]/player-controls:contents";
const STATIC_ACTIONS_TOP_CLASS =
  "contents sm:@min-[607px]/player-controls:hidden";
const STATIC_FULLSCREEN_CORNER_CLASS =
  "contents @min-[607px]/player-controls:hidden";

/**
 * Keeps a control layer hidden while the expand (maximize) motion is still
 * carrying the player to its resting place. The motion marks the full host
 * with this phase for exactly that stretch; once it clears, the layer's own
 * fade (opacity and visibility together) brings the controls in over the
 * landed video.
 */
const EXPAND_MOTION_HIDDEN_CLASS =
  "[[data-learning-player-restore-phase=expanding]_&]:!invisible [[data-learning-player-restore-phase=expanding]_&]:!opacity-0 [[data-learning-player-restore-phase=expanding]_&]:!transition-none [[data-learning-player-restore-phase=expanding]_&_*]:!pointer-events-none";
const MOBILE_TEXT_PILL_HIT_CLASS = `${MOBILE_INVISIBLE_HIT_SURFACE_CLASS} video-player-pill isolate !rounded-full !bg-transparent transition-colors duration-150 ease-out before:pointer-events-none before:absolute before:z-0 before:rounded-full before:bg-(--video-player-control-surface) before:shadow-(--video-player-control-shadow) before:transition-colors before:duration-150 before:ease-out before:content-[''] hover:!bg-transparent hover:before:bg-(--video-player-control-surface-hover) active:!bg-transparent active:before:bg-(--video-player-control-surface-active) focus-visible:!bg-transparent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--video-player-control-text)`;

/**
 * The round fullscreen button. On a phone it is a 32px circle inside a 44px
 * touch target. `desktop` makes it a 42px circle with a 23px icon, the size
 * of the play and volume pills it shares the bottom row with.
 */
function CircularFullscreenButton({ desktop = false }: { desktop?: boolean }) {
  return (
    <div
      className={`inline-flex items-center justify-center ${desktop ? "size-10.5" : "size-11"}`}
      data-player-control-hit-area="fullscreen"
    >
      <FullscreenButton
        className={`${MOBILE_INVISIBLE_HIT_SURFACE_CLASS} group/fullscreen ${desktop ? "!size-10.5" : "!size-11"} !rounded-full !bg-transparent !p-0 !shadow-none drop-shadow-none hover:!bg-transparent active:!bg-transparent focus-visible:!bg-transparent`}
        iconContainerClassName={`pointer-events-none relative z-10 grid ${desktop ? "size-10.5" : "size-8"} place-items-center rounded-full bg-(--video-player-control-surface) shadow-(--video-player-control-shadow) transition-colors duration-150 ease-out group-hover/fullscreen:bg-(--video-player-control-surface-hover) group-active/fullscreen:bg-(--video-player-control-surface-active) group-focus-visible/fullscreen:bg-(--video-player-control-surface-hover)`}
        iconSize={desktop ? 23 : 20}
      />
    </div>
  );
}

function getPlayerIconPillClass(
  mobileInteraction: boolean,
  circular = false,
): string {
  const controlClass = circular
    ? PLAYER_ICON_PILL_CLASS.replace("!h-8", "!h-9")
        .replace("!w-auto", "!w-9")
        .replace("!px-2", "!px-0")
        .replace("sm:!px-3", "sm:!px-0")
    : PLAYER_ICON_PILL_CLASS;

  return `${controlClass} ${
    mobileInteraction
      ? `${MOBILE_INVISIBLE_HIT_SURFACE_CLASS} sm:!h-8 sm:!bg-transparent ${circular ? "sm:!px-0" : "sm:!px-2"} sm:hover:!bg-transparent sm:focus-visible:!bg-transparent`
      : ""
  }`;
}

/**
 * How the desktop control row sheds controls as the player narrows.
 * 0: everything in the bottom row. 1: autoplay and settings have moved to
 * the top right corner. 2: the Lessons button has joined them there.
 * 3: the previous and next lesson buttons are hidden as well, because even
 * then the time would run into the fullscreen button.
 */
type DesktopEndControlsStage = 0 | 1 | 2 | 3;

/** The space kept between neighbouring pills in the row (gap-2). */
const DESKTOP_CONTROL_GAP = 8;
/** The row's insets: 12px before the first pill, 8px after the last. */
const DESKTOP_CONTROL_ROW_INSET = 20;
/** The volume pill at rest; hovering widens it over the time, not the row. */
const DESKTOP_VOLUME_REST_WIDTH = 42;
/** The round fullscreen button that stays below once the pill has moved. */
const DESKTOP_FULLSCREEN_BUTTON_WIDTH = 44;

/** A round, icon-only pill (the Chapters and Lessons buttons, shrunk). */
const DESKTOP_ICON_PILL_WIDTH = 38;

/**
 * The width of the Lessons pill with its label, remembered for while it
 * shows only its icon: every decision is made from full widths, or a pill
 * that shrank would seem to fit again and grow straight back.
 */
function readLessonsFullWidth(
  lessons: HTMLElement | null,
  lessonsFullWidth: { current: number },
): number {
  if (!lessons) return 0;
  if (!lessons.querySelector('[data-compact="true"]')) {
    lessonsFullWidth.current = lessons.offsetWidth;
  }
  return lessonsFullWidth.current || lessons.offsetWidth;
}

/**
 * Picks the stage from the natural widths of the pills, wherever they
 * currently sit: a control moves up at the width where the Lessons button
 * would otherwise come closer to the time than pills are to one another.
 */
function measureDesktopEndControlsStage(
  host: HTMLElement,
  frame: HTMLElement,
  actionsWithFullscreenWidth: { current: number },
  lessonNavigationWidth: { current: number },
  lessonsFullWidth: { current: number },
): DesktopEndControlsStage {
  const start = host.querySelector<HTMLElement>(
    "[data-player-desktop-start-controls]",
  );
  const lessons = host.querySelector<HTMLElement>(
    "[data-player-desktop-lessons]",
  );
  const actions = host.querySelector<HTMLElement>(
    '[data-player-control-cluster="player-actions"]',
  );
  if (!start || start.offsetWidth === 0) return 0;

  const pills = Array.from(start.children) as HTMLElement[];
  const startWidth = pills.reduce((total, pill, index) => {
    const width = pill.querySelector(".player-volume-slider")
      ? Math.min(pill.offsetWidth, DESKTOP_VOLUME_REST_WIDTH)
      : pill.offsetWidth;
    return total + width + (index > 0 ? DESKTOP_CONTROL_GAP : 0);
  }, 0);
  // The previous/next pill counts at its width even while it is hidden, or
  // hiding it would make room for itself and bring it straight back.
  const lessonNavigation = start.querySelector<HTMLElement>(
    '[data-player-control-cluster="lesson-navigation"]',
  );
  if (lessonNavigation) {
    lessonNavigationWidth.current =
      lessonNavigation.offsetWidth + DESKTOP_CONTROL_GAP;
  }
  const fullStartWidth =
    startWidth + (lessonNavigation ? 0 : lessonNavigationWidth.current);
  const lessonsWidth = lessons
    ? readLessonsFullWidth(lessons, lessonsFullWidth) + DESKTOP_CONTROL_GAP
    : 0;
  // The pill holds the fullscreen button only while it is in the bottom
  // row, so its width there is remembered for when it is not.
  const actionsHoldFullscreen = Boolean(
    actions?.closest("[data-player-desktop-end-controls]"),
  );
  if (actions && actionsHoldFullscreen) {
    actionsWithFullscreenWidth.current = actions.offsetWidth;
  }
  const actionsWidth = actions
    ? (actionsWithFullscreenWidth.current ||
        actions.offsetWidth + DESKTOP_FULLSCREEN_BUTTON_WIDTH) +
      DESKTOP_CONTROL_GAP
    : 0;
  const available = frame.clientWidth - DESKTOP_CONTROL_ROW_INSET;
  // The gap that has to remain between the time and whatever follows it.
  const base = fullStartWidth + DESKTOP_CONTROL_GAP;

  if (base + lessonsWidth - DESKTOP_CONTROL_GAP + actionsWidth <= available) {
    return 0;
  }
  if (base + lessonsWidth + DESKTOP_FULLSCREEN_BUTTON_WIDTH <= available) {
    return 1;
  }
  if (base + DESKTOP_FULLSCREEN_BUTTON_WIDTH <= available) return 2;
  return lessonNavigationWidth.current > 0 ? 3 : 2;
}

/**
 * A player shorter than this cannot show the settings popover whole: it
 * holds four two-line rows (about 244px) and opens some 60px in from the
 * player's top or bottom edge, so a shorter player cuts it to three rows or
 * fewer. Below this height the settings open as a bottom sheet instead, as
 * they do on a phone.
 */
const DESKTOP_SETTINGS_POPOVER_MIN_PLAYER_HEIGHT = 312;

/**
 * Where the settings sheet goes when a short player forces it on a wide
 * screen: across the column the video is in, edge to edge, resting on the
 * bottom edge of the rounded content frame and rounded like it there. It
 * does not go on down to the edge of the window.
 */
interface DesktopSettingsSheetPlacement {
  bottom: number;
  bottomRadius: string;
  left: number;
  width: number;
}

function measureDesktopSettingsSheetPlacement(
  host: HTMLElement,
): DesktopSettingsSheetPlacement {
  const column = host.getBoundingClientRect();
  const frame = host.closest<HTMLElement>(".courses-main-frame");
  // How far the frame's bottom edge is above the bottom of the box a fixed
  // element is placed in. That box is measured with a fixed element of its
  // own rather than taken from the window's height: on a tablet the two
  // differ (the browser's toolbar), which left a gap under the sheet.
  let bottom = 0;
  if (frame) {
    const probe = document.createElement("div");
    probe.style.cssText =
      "position:fixed;left:0;bottom:0;width:0;height:0;visibility:hidden;pointer-events:none";
    document.body.appendChild(probe);
    bottom = Math.max(
      0,
      Math.round(
        probe.getBoundingClientRect().bottom -
          frame.getBoundingClientRect().bottom,
      ),
    );
    probe.remove();
  }
  return {
    bottom,
    // The sheet takes the frame's own corners where the two meet.
    bottomRadius: frame
      ? getComputedStyle(frame).borderBottomLeftRadius
      : "0px",
    left: Math.round(column.left),
    width: Math.round(column.width),
  };
}

/** How much wider the volume pill is with its slider out (126px for 42px). */
const DESKTOP_VOLUME_OPEN_GROWTH = 84;

/**
 * Whether the volume slider, when it opens, pushes the time into the
 * Lessons button beside it in the bottom row. The row is laid out for the
 * volume pill at rest, so a row with little room to spare has none for the
 * slider. Where this is true the Lessons button fades out for as long as
 * the slider is out.
 */
function measureVolumeCrowdsLessons(host: HTMLElement): boolean {
  const start = host.querySelector<HTMLElement>(
    "[data-player-desktop-start-controls]",
  );
  const lessons = host.querySelector<HTMLElement>(
    "[data-player-desktop-end-controls] [data-player-desktop-lessons]",
  );
  if (!start || !lessons || start.offsetWidth === 0) return false;

  // Where the row's first group ends with the volume pill at rest, whatever
  // state the pill happens to be in while this is measured.
  const pills = Array.from(start.children) as HTMLElement[];
  const restWidth = pills.reduce((total, pill, index) => {
    const width = pill.querySelector(".player-volume-slider")
      ? Math.min(pill.offsetWidth, DESKTOP_VOLUME_REST_WIDTH)
      : pill.offsetWidth;
    return total + width + (index > 0 ? DESKTOP_CONTROL_GAP : 0);
  }, 0);
  const restEnd = start.getBoundingClientRect().left + restWidth;
  return (
    lessons.getBoundingClientRect().left -
      (restEnd + DESKTOP_VOLUME_OPEN_GROWTH) <
    DESKTOP_CONTROL_GAP
  );
}

/** The minimize button in the top left corner, and the gap after it. */
const DESKTOP_TOP_ROW_START_RESERVE = 52;
/** The top row's inset from the right edge. */
const DESKTOP_TOP_ROW_END_INSET = 8;

/**
 * How far the pills in the top right corner have to shrink to stay clear of
 * the minimize button in the top left one. 0: not at all. 1: Chapters shows
 * only its icon. 2: so does Lessons, the very last thing to give way.
 */
type DesktopTopRowCompactLevel = 0 | 1 | 2;

function measureDesktopTopRowCompactLevel(
  host: HTMLElement,
  frame: HTMLElement,
  stage: DesktopEndControlsStage,
  chaptersFullWidth: { current: number },
  lessonsFullWidth: { current: number },
): DesktopTopRowCompactLevel {
  const chapters = host.querySelector<HTMLElement>(
    '[data-player-control-frame] [data-player-control-hit-area="chapters"]',
  );
  // Its full width is remembered for while it is showing only the icon.
  if (chapters && chapters.dataset.compact !== "true") {
    chaptersFullWidth.current = chapters.offsetWidth;
  }
  const lessons = host.querySelector<HTMLElement>(
    "[data-player-desktop-lessons]",
  );
  const actions = host.querySelector<HTMLElement>(
    '[data-player-control-cluster="player-actions"]',
  );
  // In the bottom row the pill also holds the fullscreen button, which it
  // leaves behind when it moves up.
  const actionsWidth = actions
    ? actions.offsetWidth -
      (actions.closest("[data-player-desktop-end-controls]")
        ? DESKTOP_FULLSCREEN_BUTTON_WIDTH
        : 0)
    : 0;
  const available =
    frame.clientWidth -
    DESKTOP_TOP_ROW_START_RESERVE -
    DESKTOP_TOP_ROW_END_INSET;
  const lessonsAtTop = stage >= 2 && lessons !== null;
  const actionsSpace =
    stage >= 1 && actions ? actionsWidth + DESKTOP_CONTROL_GAP : 0;
  const lessonsSpace = lessonsAtTop
    ? readLessonsFullWidth(lessons, lessonsFullWidth) + DESKTOP_CONTROL_GAP
    : 0;
  const chaptersSpace = chapters ? chaptersFullWidth.current : 0;
  const compactChaptersSpace = chapters ? DESKTOP_ICON_PILL_WIDTH : 0;

  if (chaptersSpace + lessonsSpace + actionsSpace <= available) return 0;
  if (
    !lessonsAtTop ||
    compactChaptersSpace + lessonsSpace + actionsSpace <= available
  ) {
    return chapters ? 1 : 0;
  }
  return 2;
}

function PlayerControlSurface({
  blurred = false,
  children,
  className,
  cluster,
  holdsAutoplay = false,
}: {
  blurred?: boolean;
  children: ReactNode;
  className: string;
  cluster?: string;
  /**
   * The autoplay switch is in it, for the rules that put it away (see
   * PersistentLearningPlayerHost). Marked, not asked for with a `:has()`:
   * one for the switch had Chrome restyle the whole page, on every page,
   * at every change of an `aria-label`.
   */
  holdsAutoplay?: boolean;
}) {
  return (
    <div
      className={`${PLAYER_SURFACE_CLASS} box-border border border-solid border-transparent ${blurred ? "" : ""} ${className}`}
      data-player-control-cluster={cluster}
      data-player-cluster-autoplay={holdsAutoplay ? "" : undefined}
    >
      {children}
    </div>
  );
}

export interface CourseLessonsSecondPressHoldProps {
  isSecondPressHolding: boolean;
  handlers: {
    onClick: MouseEventHandler<HTMLButtonElement>;
    onLostPointerCapture: PointerEventHandler<HTMLButtonElement>;
    onPointerCancel: PointerEventHandler<HTMLButtonElement>;
    onPointerDown: PointerEventHandler<HTMLButtonElement>;
    onPointerMove: PointerEventHandler<HTMLButtonElement>;
    onPointerUp: PointerEventHandler<HTMLButtonElement>;
  };
}

export interface LessonPlayerControlsProps {
  /**
   * The video area is short (see LESSON_PLAYER_SHORT_HEIGHT): the seek
   * tooltip becomes the centred pill, as on a phone.
   */
  shortPlayer?: boolean;
  /**
   * The video area is too short for anything above the control bar: the
   * seek pill shows the time alone and sits in the bar's own row.
   */
  seekTimeOnly?: boolean;
  ambientEnabled: boolean;
  /** False leaves ambient mode out of the settings. */
  showAmbientControl?: boolean;
  /** An audio lesson: no picture, so no picture-in-picture. */
  audioOnly?: boolean;
  /**
   * Classes for the phone layout's settings and chapters sheets outside a
   * sideways full screen (a page that shows the phone layout on a wide
   * screen narrows them).
   */
  sheetPanelClassName?: string;
  /**
   * How the phone layout opens its settings: as a sheet from the bottom of
   * the screen, or as the desktop's menu in the player.
   */
  settingsPresentation?: "sheet" | "popover";
  /**
   * The phone layout keeps a thin progress line along the video's foot
   * while its controls are hidden. False hides it with them.
   */
  progressWhileHidden?: boolean;
  autoplayEnabled: boolean;
  showAutoplayControl?: boolean;
  circularSettingsControl?: boolean;
  /** False leaves the settings button out (a chat's videos). */
  showSettingsControl?: boolean;
  showLessonNavigation?: boolean;
  canGoNext: boolean;
  canGoPrevious: boolean;
  /** The lessons the two buttons open, by name. */
  nextLessonTitle?: string;
  previousLessonTitle?: string;
  controlsSuppressed?: boolean;
  /**
   * The end screen is over the video. The controls stay up over it, so the
   * learner can still scrub or press play. Starting to drag the timeline
   * closes the end screen (`onEndScreenDismiss`).
   */
  endScreenOpen?: boolean;
  onEndScreenDismiss?: () => void;
  courseLessonsOpen?: boolean;
  /** The lessons beside the video in full screen. */
  courseLessonsFullscreenOpen?: boolean;
  courseLessonsDrawerOpen?: boolean;
  courseLessonsPanel?: ReactNode;
  courseLessonsSecondPressHold?: CourseLessonsSecondPressHoldProps;
  courseLessonsShortcutLabel?: string;
  courseLessonsSidePanel?: boolean;
  /** The lessons drawer is a bottom sheet rather than a side drawer. */
  courseLessonsBottomSheet?: boolean;
  /** Shown as the heading of the chapters panel. */
  lessonTitle?: string;
  /**
   * The lesson's place in the whole course, counted across its sections
   * (1-based), and how many lessons the course has: the full-screen title
   * shows them where the theme words them (`chrome.lessonLabel`).
   */
  lessonIndex?: number;
  totalLessons?: number;
  /**
   * Element covering the course content column. When present the chapters
   * panel slides over it; otherwise it slides over the video's right edge.
   */
  chaptersPanelHost?: HTMLElement | null;
  onAmbientEnabledChange: (enabled: boolean) => void;
  onAutoplayEnabledChange: (enabled: boolean) => void;
  onCourseLessonsToggle?: (presentation: "drawer" | "side") => void;
  onGoNext: () => void;
  onGoPrevious: () => void;
  onMinimize?: () => void;
  onMobileLandscapeFullscreenChange?: (active: boolean) => void;
}

export function LessonPlayerMinimizeControl({
  icon,
  mobileFullscreen = false,
  onMinimize,
}: {
  icon: ReactNode;
  mobileFullscreen?: boolean;
  onMinimize: () => void;
}) {
  return (
    <div
      className={`pointer-events-auto absolute left-2 top-2 ${mobileFullscreen ? "!left-3 sm:!left-3" : ""}`}
      data-player-fullscreen-swipe-top-zone=""
    >
      <PlayerIconButton
        label={LEARNING_PLAYER_MINIMIZE_LABEL}
        title={LEARNING_PLAYER_MINIMIZE_TITLE}
        aria-keyshortcuts={LEARNING_PLAYER_MINIMIZE_SHORTCUT}
        className={`${MOBILE_INVISIBLE_HIT_SURFACE_CLASS} !size-9 !rounded-full !bg-transparent !shadow-none drop-shadow-none`}
        icon={icon}
        onClick={onMinimize}
      />
    </div>
  );
}

export function CourseLessonsButton({
  open,
  onToggle,
  secondPressHold,
  shortcutLabel,
  sidePanel,
  opensFromBottom,
  textSize = "xs",
  scrollportId,
  compact = false,
}: {
  /** Icon only, for a row with no room for the word and its arrow. */
  compact?: boolean;
  open: boolean;
  onToggle: () => void;
  secondPressHold?: CourseLessonsSecondPressHoldProps;
  shortcutLabel?: string;
  sidePanel: boolean;
  /**
   * The lessons open as a bottom sheet. Only then does the arrow point
   * down and flip while the sheet is open; everywhere else the lessons come
   * in from the right, so the arrow points right and stays put.
   */
  opensFromBottom: boolean;
  textSize?: "xs" | "sm";
  scrollportId?: string;
}) {
  const controlsId =
    scrollportId ??
    (sidePanel
      ? "learning-fullscreen-course-curriculum-scrollport"
      : "lesson-drawer-curriculum-scrollport");
  const textClasses = textSize === "sm" ? "!text-sm" : "!text-xs";
  const sizeClasses =
    textSize === "sm"
      ? "h-10.5 px-3.5 py-[3px] before:inset-0"
      : "h-11 px-4 py-0 before:inset-x-0.5 before:inset-y-1.5";
  const labelRowClass =
    textSize === "sm"
      ? "relative z-10 inline-flex h-8 -translate-y-px items-center gap-1.5 leading-none"
      : "relative z-10 inline-flex h-full -translate-y-px items-center gap-1.5 leading-none";

  return (
    <button
      type="button"
      aria-label={open ? "Close lessons" : "Open lessons"}
      aria-expanded={open}
      aria-controls={controlsId}
      aria-keyshortcuts={
        shortcutLabel ? COURSE_CONTENT_SHORTCUT_ARIA : undefined
      }
      title={
        shortcutLabel
          ? `${open ? "Close" : "Open"} lessons (${shortcutLabel})`
          : undefined
      }
      data-course-lessons-presentation={sidePanel ? "side" : "drawer"}
      data-course-lessons-open={sidePanel && open ? "true" : undefined}
      data-player-control=""
      data-player-control-hit-area="course-lessons"
      data-compact={compact ? "true" : undefined}
      data-second-press-holding={
        secondPressHold?.isSecondPressHolding || undefined
      }
      className={cn(
        `${MOBILE_TEXT_PILL_HIT_CLASS} relative inline-flex items-center justify-center font-semibold leading-none tracking-[0.01em] ${sizeClasses} ${textClasses}`,
        compact && "w-9.5 px-0",
      )}
      {...(secondPressHold?.handlers ?? {})}
      onClick={secondPressHold ? secondPressHold.handlers.onClick : onToggle}
    >
      <span className={labelRowClass}>
        {compact ? <Queue size={18} aria-hidden="true" /> : null}
        <span
          className={
            compact ? "sr-only" : "inline-flex items-center leading-none"
          }
        >
          Lessons
        </span>
        {compact ? null : (
          <span
            className={`learning-curriculum__section-arrow inline-flex items-center justify-center leading-none [&_svg]:block${open && opensFromBottom ? " is-open" : ""}`}
            aria-hidden="true"
          >
            {opensFromBottom ? (
              <CaretDown size={15} className="-mb-[2.5px]" />
            ) : (
              <CaretRight size={15} className="-mb-[2.5px]" />
            )}
          </span>
        )}
      </span>
    </button>
  );
}

function AutoplayToggle({
  enabled,
  mobileInteraction,
  onEnabledChange,
}: {
  enabled: boolean;
  mobileInteraction: boolean;
  onEnabledChange: (enabled: boolean) => void;
}) {
  const { autoplay, icons, id: themeId } = usePlayerTheme();
  const shownEnabled = enabled;
  const OnIcon = icons.play;
  const OffIcon = icons.pause;
  if (themeId !== "youtube") {
    return (
      <ThemedAutoplayToggle
        autoplay={autoplay ?? {}}
        enabled={shownEnabled}
        mobileInteraction={mobileInteraction}
        onEnabledChange={onEnabledChange}
      />
    );
  }
  return (
    <button
      type="button"
      role="switch"
      aria-checked={shownEnabled}
      aria-label="Autoplay next lesson"
      data-player-part="autoplay"
      title={shownEnabled ? "Autoplay is on" : "Autoplay is off"}
      data-player-control=""
      className={`group/autoplay relative inline-flex h-8 w-auto shrink-0 items-center justify-center px-2 text-white !shadow-none drop-shadow-none max-sm:hover:!bg-transparent max-sm:active:!bg-white/14 max-sm:focus-visible:!bg-transparent sm:h-9 sm:px-3 ${PLAYER_INNER_CONTROL_CLASS} ${mobileInteraction ? "sm:!h-8 sm:!px-2 sm:hover:!bg-transparent sm:active:!bg-white/14 sm:focus-visible:!bg-transparent" : ""}`}
      onClick={() => onEnabledChange(!shownEnabled)}
    >
      <span
        aria-hidden="true"
        className={`relative block h-3.5 w-8 rounded-full border-0 bg-black/40 transition-colors duration-150 sm:h-4 sm:w-9 ${mobileInteraction ? "sm:!h-3.5 sm:!w-8" : ""}`}
        data-autoplay-track=""
        data-autoplay-track-state={shownEnabled ? "on" : "off"}
      >
        <span
          className={`absolute top-1/2 grid size-4.5 -translate-y-1/2 place-items-center rounded-full shadow-[0_1px_5px_rgba(0,0,0,0.38)] transition-[left,background-color,color] sm:size-5 ${mobileInteraction ? "sm:!size-4.5" : ""} ${
            shownEnabled
              ? `left-3.5 bg-white text-black sm:left-4.5 ${mobileInteraction ? "sm:!left-3.5" : ""}`
              : "-left-0.5 bg-white/42 text-white"
          }`}
          data-autoplay-knob=""
        >
          <span
            className={shownEnabled ? "contents" : "hidden"}
            data-autoplay-icon="on"
          >
            <OnIcon
              size={11}
              active
              className={mobileInteraction ? "sm:!size-2.75" : "sm:size-3"}
            />
          </span>
          <span
            className={shownEnabled ? "hidden" : "contents"}
            data-autoplay-icon="off"
          >
            <OffIcon
              size={11}
              active={false}
              className={mobileInteraction ? "sm:!size-2.75" : "sm:size-3"}
            />
          </span>
        </span>
      </span>
    </button>
  );
}

/**
 * The autoplay switch of the designed themes: the knob rides inside the
 * track, so it always shows against the track's colour, with the theme's
 * word before it; or a small square (Mono) or an ON/OFF tag (Phantom).
 */
function ThemedAutoplayToggle({
  autoplay,
  enabled,
  mobileInteraction,
  onEnabledChange,
}: {
  autoplay: PlayerThemeAutoplay;
  enabled: boolean;
  mobileInteraction: boolean;
  onEnabledChange: (enabled: boolean) => void;
}) {
  const style = autoplay.style ?? "switch";
  return (
    <button
      type="button"
      role="switch"
      aria-checked={enabled}
      aria-label="Autoplay next lesson"
      data-player-part="autoplay"
      title={enabled ? "Autoplay is on" : "Autoplay is off"}
      data-player-control=""
      data-autoplay-style={style}
      className={`group/autoplay relative inline-flex h-8 w-auto shrink-0 items-center justify-center gap-2 px-2 text-white !shadow-none drop-shadow-none sm:h-9 sm:px-2.5 ${PLAYER_INNER_CONTROL_CLASS} ${mobileInteraction ? "sm:!h-8 sm:!px-2" : ""}`}
      onClick={() => onEnabledChange(!enabled)}
    >
      {autoplay.label ? (
        <span
          data-autoplay-label=""
          className={`text-[0.6875rem] leading-none font-bold tracking-[0.06em] ${
            // A switch speaks for itself on a phone; a square or a tag
            // means nothing without its word.
            style === "switch"
              ? mobileInteraction
                ? "hidden"
                : "max-sm:hidden"
              : ""
          }`}
        >
          {autoplay.label}
        </span>
      ) : null}
      {style === "square" ? (
        <span
          aria-hidden="true"
          data-autoplay-square=""
          className={`block size-2 border border-current ${enabled ? "bg-current" : "bg-transparent"}`}
        />
      ) : style === "tag" ? (
        <span
          aria-hidden="true"
          data-autoplay-tag=""
          className={`px-1.5 py-[3px] text-[0.625rem] leading-none font-semibold ${
            enabled
              ? "bg-(--video-player-accent) text-(--video-player-accent-contrast)"
              : "text-(--video-player-control-text-muted) ring-1 ring-current ring-inset"
          }`}
        >
          {enabled ? "ON" : "OFF"}
        </span>
      ) : (
        <span
          aria-hidden="true"
          data-autoplay-switch=""
          className={`relative block h-4 w-7.5 shrink-0 rounded-full transition-colors duration-150 sm:h-[18px] sm:w-8 ${
            enabled
              ? "bg-(--video-player-accent)"
              : "bg-[color-mix(in_srgb,var(--video-player-control-text,#fff)_24%,transparent)]"
          }`}
        >
          <span
            data-autoplay-switch-knob=""
            className={`absolute top-0.5 size-3 rounded-full transition-[left,background-color] duration-150 sm:size-3.5 ${
              enabled
                ? "left-4 bg-(--video-player-switch-knob,var(--video-player-accent-contrast)) sm:left-4"
                : "left-0.5 bg-[color-mix(in_srgb,var(--video-player-control-text,#fff)_80%,transparent)]"
            }`}
          />
        </span>
      )}
    </button>
  );
}

/**
 * The lesson's name in the top left of a full-screen player, for the themes
 * whose `chrome.topTitle` asks for it: the title as it is, a file name for
 * the terminal look (`setting-up-node.mp4`) or a session tag
 * (`setting_up_node`). Pressed, it opens the course lessons, as the title
 * under the video does. After it, on a tag, the lesson's place in the whole
 * course where the theme words it (`chrome.lessonLabel`, "L7/121"), as the
 * Chapters button shows the chapter's.
 */
function LessonTopTitle({
  title,
  lessonIndex,
  totalLessons,
  onOpenLessons,
}: {
  title: string;
  lessonIndex?: number;
  totalLessons?: number;
  onOpenLessons: () => void;
}) {
  const chrome = usePlayerTheme().chrome;
  const variant = chrome?.topTitle;
  if (!variant) return null;
  const counted =
    lessonIndex !== undefined &&
    lessonIndex > 0 &&
    totalLessons !== undefined &&
    totalLessons >= lessonIndex;
  const pad = (value: number) => String(value).padStart(2, "0");
  const lessonLabel =
    chrome.lessonLabel && counted
      ? chrome.lessonLabel.replace(
          /\{(\w+)\}/gu,
          (token, name: string) =>
            ({
              n: String(lessonIndex),
              total: String(totalLessons),
              nn: pad(lessonIndex),
              tt: pad(totalLessons),
            })[name] ?? token,
        )
      : null;
  const words = title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/gu, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
  const text =
    variant === "file"
      ? `${words.join("-")}.mp4`
      : variant === "session"
        ? words.join("_")
        : title;
  return (
    <button
      type="button"
      data-player-top-title={variant}
      title={title}
      aria-label={`Open course lessons for ${title}${
        counted ? `, lesson ${lessonIndex} of ${totalLessons}` : ""
      }`}
      className="pointer-events-auto absolute top-2 left-13 hidden h-9.5 max-w-[min(28rem,calc(100%-22rem))] cursor-pointer items-center gap-2 truncate !rounded-(--video-player-control-radius) bg-(--video-player-control-surface) px-3 text-sm font-bold text-(--video-player-control-text) transition-colors duration-150 hover:bg-(--video-player-control-surface-hover) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--video-player-control-text) sm:inline-flex"
      onClick={onOpenLessons}
    >
      {variant === "title" ? null : variant === "file" ? (
        <FileVideo
          aria-hidden="true"
          data-player-top-title-mark=""
          size={17}
          weight="bold"
          className="shrink-0 text-(--video-player-accent)"
        />
      ) : (
        <>
          <TerminalWindow
            aria-hidden="true"
            data-player-top-title-mark=""
            size={17}
            weight="bold"
            className="shrink-0 text-(--video-player-accent)"
          />
          <span
            data-player-top-title-prefix=""
            className="shrink-0 tracking-[0.08em] text-(--video-player-accent)"
          >
            LESSON
          </span>
        </>
      )}
      <span className="truncate">{text}</span>
      {lessonLabel ? (
        <span
          data-player-top-title-lesson=""
          className="shrink-0 rounded-[min(var(--video-player-control-radius,6px),6px)] bg-(--video-player-accent) px-1.5 py-1 [font-family:var(--video-player-numeric-font,inherit)] text-[0.6875rem] leading-none font-bold text-(--video-player-accent-contrast) tabular-nums"
        >
          {lessonLabel}
        </span>
      ) : null}
    </button>
  );
}

function LessonNavigationButton({
  direction,
  disabled,
  lessonTitle,
  titleDisplay = "hover",
  className = PLAYER_INNER_CONTROL_CLASS,
  iconSize = 24,
  onClick,
}: {
  direction: "next" | "previous";
  disabled: boolean;
  /** The lesson the button opens. */
  lessonTitle?: string;
  /**
   * Where its name shows: over the button while it is pointed at or focused,
   * always under it (a finger cannot point), or only to a screen reader.
   */
  titleDisplay?: "hover" | "below" | "none";
  className?: string;
  iconSize?: number;
  onClick: () => void;
}) {
  const { icons } = usePlayerTheme();
  const Icon = direction === "previous" ? icons.previous : icons.next;
  const shortcut = direction === "previous" ? "Shift+P" : "Shift+N";
  const label = lessonNavigationLabel(direction, lessonTitle);
  const hint = lessonTitle && titleDisplay === "hover";
  return (
    <PlayerIconButton
      label={label}
      aria-keyshortcuts={shortcut}
      title={hint ? "" : `${label} (${shortcut})`}
      disabled={disabled}
      className={cn("group/lesson relative", className)}
      icon={
        <>
          <Icon size={iconSize} active />
          {hint ? (
            <span
              className="pointer-events-none absolute bottom-full left-0 z-50 mb-8 hidden max-w-72 items-center gap-1.5 rounded bg-black/90 px-2 py-1 text-xs font-medium whitespace-nowrap text-white shadow-lg group-hover/lesson:flex group-focus-visible/lesson:flex"
              data-lesson-navigation-title=""
            >
              <span className="truncate">{lessonTitle}</span>
              <kbd className="shrink-0 rounded bg-white/20 px-1 text-[10px] font-semibold">
                {shortcut}
              </kbd>
            </span>
          ) : null}
          {lessonTitle && titleDisplay === "below" ? (
            <span
              className="pointer-events-none absolute top-full left-1/2 mt-1 line-clamp-2 w-24 -translate-x-1/2 text-center text-[0.6875rem] leading-3.5 font-medium text-white [text-shadow:0_1px_3px_rgb(0_0_0/0.9)]"
              data-lesson-navigation-title=""
            >
              {lessonTitle}
            </span>
          ) : null}
        </>
      }
      onClick={onClick}
    />
  );
}

/**
 * The previous or next lesson button in the middle of the player, either
 * side of the play button. A reading lesson's controls use it too, so the
 * two are the same size.
 */
export function CentralLessonNavigationButton({
  direction,
  disabled,
  lessonTitle,
  titleShown = true,
  onClick,
}: {
  direction: "next" | "previous";
  disabled: boolean;
  lessonTitle?: string;
  titleShown?: boolean;
  onClick: () => void;
}) {
  return (
    <PlayerControlSurface
      cluster={`mobile-${direction}`}
      className="grid size-11.5 place-items-center rounded-full !border-0 p-0 backdrop-blur-none"
    >
      <LessonNavigationButton
        direction={direction}
        disabled={disabled}
        lessonTitle={lessonTitle}
        titleDisplay={titleShown ? "below" : "none"}
        className={`${MOBILE_INVISIBLE_HIT_SURFACE_CLASS} ${PLAYER_INNER_CONTROL_CLASS} !size-11.5`}
        iconSize={22}
        onClick={onClick}
      />
    </PlayerControlSurface>
  );
}

/**
 * The previous and next lesson buttons in one pill, as the bottom row of
 * the player has them on a computer. A reading's row uses it too.
 */
export function LessonNavigationPill({
  canGoNext,
  canGoPrevious,
  nextLessonTitle,
  previousLessonTitle,
  onGoNext,
  onGoPrevious,
}: {
  canGoNext: boolean;
  canGoPrevious: boolean;
  nextLessonTitle?: string;
  previousLessonTitle?: string;
  onGoNext: () => void;
  onGoPrevious: () => void;
}) {
  return (
    <PlayerControlSurface
      blurred
      cluster="lesson-navigation"
      className="inline-flex h-10.5 items-center rounded-full p-[3px]"
    >
      <LessonNavigationButton
        direction="previous"
        disabled={!canGoPrevious}
        lessonTitle={previousLessonTitle}
        onClick={onGoPrevious}
      />
      <LessonNavigationButton
        direction="next"
        disabled={!canGoNext}
        lessonTitle={nextLessonTitle}
        onClick={onGoNext}
      />
    </PlayerControlSurface>
  );
}

/**
 * Any other button in the 42px circle of the player's full screen button
 * on a computer (pass a 23px icon), for a reading's own controls.
 */
export function PlayerCircleIconButton({
  cluster,
  icon,
  label,
  onClick,
}: {
  cluster: string;
  icon: ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <PlayerControlSurface
      cluster={cluster}
      className="grid size-10.5 place-items-center rounded-full !border-0 p-0 backdrop-blur-none"
    >
      <PlayerIconButton
        label={label}
        title={label}
        className={`${MOBILE_INVISIBLE_HIT_SURFACE_CLASS} ${PLAYER_INNER_CONTROL_CLASS} !size-10.5`}
        icon={icon}
        onClick={onClick}
      />
    </PlayerControlSurface>
  );
}

function LessonTimeControl({ mobile = false }: { mobile?: boolean }) {
  if (mobile) {
    return (
      <div
        className="inline-flex h-11 items-center"
        data-player-control-hit-area="time"
      >
        <TimeDisplay
          interactive
          className={`${MOBILE_TEXT_PILL_HIT_CLASS} !relative !inline-flex !h-11 !items-center !px-4 !py-0 !text-xs !leading-4 before:inset-x-0.5 before:inset-y-1.5`}
        />
      </div>
    );
  }

  return (
    <PlayerControlSurface
      blurred
      cluster="time"
      className="inline-flex h-10.5 items-center rounded-full p-[3px]"
    >
      <TimeDisplay
        interactive
        className={`${PLAYER_INNER_CONTROL_CLASS} !inline-flex !h-9 !items-center !px-3.5 !text-sm`}
      />
    </PlayerControlSurface>
  );
}

/** Shift+C, for the chapters. */
const CHAPTERS_SHORTCUT_CODE = "KeyC";

type SwitchPreference = keyof Pick<
  LearningPreferences,
  | "lessonListThemeInPage"
  | "lessonListThemeInFullscreen"
  | "lessonListThemeInDrawer"
  | "chaptersThemeInFullscreen"
  | "chaptersThemeInSheet"
  | "numberKeysSeekVideo"
>;

/**
 * Settings > Advanced: which keys the player shows (each hidden one says
 * the shortcut that still does its job), and where the lessons list and the
 * chapters take the player theme's look.
 */
function getAdvancedSettings({
  hasChapters,
  hasLessonNavigation,
  hasLessons,
  hasMinimize,
  icons,
  lessonsShortcut,
  mobileInteraction,
  preferences,
  themed,
}: {
  hasChapters: boolean;
  hasLessonNavigation: boolean;
  hasLessons: boolean;
  hasMinimize: boolean;
  icons: ReturnType<typeof usePlayerTheme>["icons"];
  lessonsShortcut: string;
  /** A touch screen minimizes with a swipe down, not the I key. */
  mobileInteraction: boolean;
  preferences: PlayerLayoutPreferences;
  themed: boolean;
}): SettingsMenuSection[] {
  const hidden = preferences.hiddenPlayerControls;
  const keyToggle = (
    control: HideablePlayerControl,
    label: string,
    shortcut: string,
    icon: ReactNode,
  ): SettingsMenuToggle => {
    const shown = !hidden.includes(control);
    return {
      id: `player-key-${control}`,
      label,
      description: shown ? `Shortcut: ${shortcut}` : `Hidden. Use ${shortcut}`,
      icon,
      checked: shown,
      onCheckedChange: (checked) =>
        updateLearningPreferences({
          hiddenPlayerControls: checked
            ? hidden.filter((entry) => entry !== control)
            : [...hidden, control],
        }),
    };
  };
  const ChaptersIcon = icons.chapters;
  const VolumeIcon = icons.volumeHigh;
  const NextIcon = icons.next;
  const MinimizeIcon = icons.minimize;
  const keys: SettingsMenuToggle[] = [
    ...(hasLessons
      ? [
          keyToggle(
            "lessons",
            "Lessons",
            lessonsShortcut,
            <Queue size={17} aria-hidden="true" />,
          ),
        ]
      : []),
    ...(hasChapters
      ? [
          keyToggle(
            "chapters",
            "Chapters",
            "Shift+C",
            <ChaptersIcon size={17} />,
          ),
        ]
      : []),
    keyToggle("volume", "Volume", "M, ↑ and ↓", <VolumeIcon size={17} />),
    ...(hasLessonNavigation
      ? [
          keyToggle(
            "lesson-navigation",
            "Previous and next",
            "Shift+P and Shift+N",
            <NextIcon size={17} />,
          ),
        ]
      : []),
    ...(hasMinimize
      ? [
          {
            ...keyToggle(
              "minimize",
              LEARNING_PLAYER_MINIMIZE_LABEL,
              LEARNING_PLAYER_MINIMIZE_SHORTCUT,
              <MinimizeIcon size={17} />,
            ),
            // The same line shown or hidden: how to minimize without it.
            description: mobileInteraction
              ? "Swipe down on the video to minimize"
              : `Press ${LEARNING_PLAYER_MINIMIZE_SHORTCUT} to minimize or restore`,
          },
        ]
      : []),
  ];
  const themeToggle = (
    key: SwitchPreference,
    label: string,
  ): SettingsMenuToggle => ({
    id: key,
    label,
    checked: preferences[key],
    onCheckedChange: (checked) => updateLearningPreferences({ [key]: checked }),
  });

  const numberKeysSwitched = preferences.numberKeysSeekVideo;

  return [
    { id: "player-keys", label: "Keys on the player", toggles: keys },
    {
      id: "shortcuts",
      label: "Shortcuts",
      toggles: [
        {
          ...themeToggle("numberKeysSeekVideo", "Switch number shortcuts"),
          description: numberKeysSwitched
            ? "1-9 jump in the video. Alt+1-9 open the sidebar's pages"
            : "1-9 open the sidebar's pages. Alt+1-9 jump in the video",
        },
      ],
    },
    // YouTube keeps the app's own look everywhere: nothing to choose.
    ...(themed
      ? [
          {
            id: "lessons-theme",
            label: "Lessons follow the video theme",
            toggles: [
              themeToggle("lessonListThemeInPage", "Beside the video"),
              themeToggle("lessonListThemeInFullscreen", "In full screen"),
              themeToggle("lessonListThemeInDrawer", "Phone drawer"),
            ],
          },
          {
            id: "chapters-theme",
            label: "Chapters follow the video theme",
            toggles: [
              themeToggle("chaptersThemeInFullscreen", "Over the video"),
              themeToggle("chaptersThemeInSheet", "Phone sheet"),
            ],
          },
        ]
      : []),
  ];
}

function AmbientModeIcon({ enabled }: { enabled: boolean }) {
  return (
    <span
      aria-hidden="true"
      data-ambient-mode-icon=""
      data-ambient-mode-icon-state={enabled ? "on" : "off"}
      className={`block h-3 w-4.5 rounded-[2px] border border-current text-white transition-[border-color,box-shadow,color] duration-200 ease-out ${
        enabled ? "shadow-[0_0_10.5px_rgba(255,255,255,0.72)]" : "shadow-none"
      }`}
    />
  );
}

/** See `wideLessonsBeside` in `LessonPlayerControls`. */
function markWideLessonsBeside(shell: HTMLElement, wide: boolean) {
  if (wide) shell.setAttribute("data-fullscreen-lessons-beside", "wide");
  else shell.removeAttribute("data-fullscreen-lessons-beside");
}

export function LessonPlayerControls({
  shortPlayer = false,
  seekTimeOnly = false,
  ambientEnabled,
  showAmbientControl = true,
  audioOnly = false,
  sheetPanelClassName,
  settingsPresentation = "sheet",
  progressWhileHidden = true,
  autoplayEnabled,
  showAutoplayControl = true,
  circularSettingsControl = false,
  showSettingsControl = true,
  showLessonNavigation: lessonNavigationOffered = true,
  canGoNext,
  canGoPrevious,
  nextLessonTitle,
  previousLessonTitle,
  controlsSuppressed = false,
  endScreenOpen = false,
  onEndScreenDismiss,
  courseLessonsOpen = false,
  courseLessonsFullscreenOpen = false,
  courseLessonsDrawerOpen = false,
  courseLessonsPanel,
  courseLessonsSecondPressHold,
  courseLessonsShortcutLabel,
  courseLessonsSidePanel = false,
  courseLessonsBottomSheet = false,
  lessonTitle,
  lessonIndex,
  totalLessons,
  chaptersPanelHost,
  onAmbientEnabledChange,
  onAutoplayEnabledChange,
  onCourseLessonsToggle,
  onGoNext,
  onGoPrevious,
  onMinimize,
  onMobileLandscapeFullscreenChange,
}: LessonPlayerControlsProps) {
  const chaptersPanelId = useId();
  const [chaptersRequested, setChaptersRequested] = useState(false);
  const hasChapters = useChapters().chapters.length > 0;
  const chaptersOpen = chaptersRequested && hasChapters;
  // Keys the learner took off the player (settings > Advanced); each still
  // works from its shortcut.
  const layoutPreferences = usePlayerLayoutPreferences();
  const hiddenControls = layoutPreferences.hiddenPlayerControls;
  const showLessonNavigation =
    lessonNavigationOffered && !hiddenControls.includes("lesson-navigation");
  const lessonsKeyShown =
    Boolean(onCourseLessonsToggle) && !hiddenControls.includes("lessons");
  const chaptersKeyShown = hasChapters && !hiddenControls.includes("chapters");
  const volumeKeyShown = !hiddenControls.includes("volume");
  const minimizeKeyShown = !hiddenControls.includes("minimize");
  const shortcutPlatform = useShortcutPlatform();

  // Shift+C opens and closes the chapters, the way their key does (C alone
  // switches captions).
  useEffect(() => {
    if (!hasChapters) return undefined;
    const toggleChapters = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.repeat ||
        event.isComposing ||
        !event.shiftKey ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.code !== CHAPTERS_SHORTCUT_CODE ||
        isEditingShortcutTarget(event.target)
      ) {
        return;
      }
      event.preventDefault();
      setChaptersRequested((requested) => !requested);
    };
    window.addEventListener("keydown", toggleChapters);
    return () => window.removeEventListener("keydown", toggleChapters);
  }, [hasChapters]);
  const wideViewport = useSyncExternalStore(
    subscribeToWideViewport,
    getWideViewportSnapshot,
    getWideViewportServerSnapshot,
  );
  const hydrated = useSyncExternalStore(
    subscribeToNothing,
    getHydratedSnapshot,
    getHydratedServerSnapshot,
  );
  const timelineAnchorRef = useRef<HTMLSpanElement>(null);
  const [timelineHost, setTimelineHost] = useState<HTMLElement | null>(null);
  const controlFrameRef = useRef<HTMLDivElement>(null);
  const actionsWithFullscreenWidthRef = useRef(0);
  const chaptersFullWidthRef = useRef(0);
  const lessonNavigationWidthRef = useRef(0);
  const lessonsFullWidthRef = useRef(0);
  const [desktopSettingsSheet, setDesktopSettingsSheet] =
    useState<DesktopSettingsSheetPlacement | null>(null);
  const desktopSettingsAsSheet = desktopSettingsSheet !== null;
  const [desktopTopRowCompactLevel, setDesktopTopRowCompactLevel] =
    useState<DesktopTopRowCompactLevel>(0);
  const [volumeCrowdsLessons, setVolumeCrowdsLessons] = useState(false);
  const [desktopEndControlsStage, setDesktopEndControlsStage] =
    useState<DesktopEndControlsStage>(0);
  const [mobileSettingsSheetHost, setMobileSettingsSheetHost] =
    useState<HTMLDivElement | null>(null);
  const playerTheme = usePlayerTheme();
  const MinimizeIcon = playerTheme.icons.minimize;
  // Autoplay is switched inside the settings menu, except in a theme that
  // keeps it beside the settings key (`autoplay.placement`, YouTube).
  const autoplayInSettings =
    showAutoplayControl && playerTheme.autoplay?.placement !== "bar";
  const autoplayInBar = showAutoplayControl && !autoplayInSettings;
  const AutoplayIcon = playerTheme.icons.play;
  const mobileInteraction = usePlayerMobileInteraction();
  const controller = usePlayerController();
  const {
    stalled,
    controlsVisible,
    error,
    fullscreen,
    lifecycle,
    previewing,
    screenLocked,
    scrubbing,
    settingsView,
  } = usePlayerState(
    ({ media, ui }) => ({
      stalled: isPlaybackStalled(media),
      controlsVisible: ui.controlsVisible,
      error: media.error,
      fullscreen: ui.fullscreen,
      lifecycle: media.lifecycle,
      // Whether a moment is previewed, not which: the time changes on every
      // move over the timeline, and this whole bar re-rendered for each.
      previewing: ui.previewTime !== null,
      screenLocked: ui.screenLocked,
      scrubbing: ui.scrubbing,
      settingsView: ui.settingsView,
    }),
    (left, right) =>
      left.stalled === right.stalled &&
      left.controlsVisible === right.controlsVisible &&
      left.error === right.error &&
      left.fullscreen === right.fullscreen &&
      left.lifecycle === right.lifecycle &&
      left.previewing === right.previewing &&
      left.screenLocked === right.screenLocked &&
      left.scrubbing === right.scrubbing &&
      left.settingsView === right.settingsView,
  );
  const settingsOpen = settingsView !== "closed";
  const settingsSubmenuOpen =
    settingsView !== "closed" && settingsView !== "main";
  const captionsOptionsOpen = settingsView === "captions-options";

  // System / mobile back button: step back through nested settings submenus
  // before closing the settings menu (Task #84).
  useBackDismiss({
    open: settingsOpen,
    onDismiss: () => controller.setSettingsView("closed"),
  });
  useBackDismiss({
    open: settingsSubmenuOpen,
    onDismiss: () => controller.setSettingsView("main"),
  });
  useBackDismiss({
    open: captionsOptionsOpen,
    onDismiss: () => controller.setSettingsView("captions"),
  });
  const ready = lifecycle === "ready";
  const hasError = lifecycle === "error" || Boolean(error);
  // Held up for data (not the raw buffering flag: see isPlaybackStalled).
  const loading = lifecycle !== "ready" || stalled;
  const visible =
    !controlsSuppressed &&
    !screenLocked &&
    (controlsVisible || settingsOpen || endScreenOpen);
  // Moving the timeline means the learner is going back into the video:
  // the end screen goes as the drag starts, not once it is let go.
  useEffect(() => {
    if (endScreenOpen && scrubbing) onEndScreenDismiss?.();
  }, [endScreenOpen, onEndScreenDismiss, scrubbing]);
  const minimizeVisible =
    !controlsSuppressed && !screenLocked && (visible || loading || hasError);
  const mobileFullscreen = mobileInteraction && fullscreen;
  // Pointer devices on a wide viewport keep the top edge for chapters only;
  // settings and autoplay join the bottom control row.
  const desktopLayout = !mobileInteraction && wideViewport;
  const lessonNavigationHidden = desktopLayout && desktopEndControlsStage >= 3;
  // Hovering the volume pill opens its slider over the time beside it. Once
  // the row is tight (Lessons has had to move up), it opens 30px less far.
  const volumeOpenWidthClass =
    desktopLayout && desktopEndControlsStage >= 2
      ? "hover:!w-24 focus-within:!w-24 [&:hover_.player-volume-slider]:!w-13.5 [&:focus-within_.player-volume-slider]:!w-13.5"
      : "hover:!w-31.5 focus-within:!w-31.5";
  // Fullscreen shows only the video shell, so the column host is off screen.
  const chaptersSideHost =
    desktopLayout && !fullscreen ? (chaptersPanelHost ?? null) : null;
  const persistentProgressVisible =
    progressWhileHidden &&
    ready &&
    !controlsSuppressed &&
    mobileInteraction &&
    !fullscreen;
  const timelineDisplayed = visible || persistentProgressVisible;
  const landscapeOrientation = useLandscapeOrientation();
  const mobileLandscapeFullscreen = mobileFullscreen && landscapeOrientation;
  // Full screen shows the video shell alone, so the page's own lesson list
  // (beside the video on a wide screen) is out of sight: the lessons open
  // beside the video inside full screen instead, on a wide screen as on a
  // phone turned sideways.
  const fullscreenLessonsBeside =
    mobileLandscapeFullscreen || (fullscreen && desktopLayout);
  const fullscreenCoursePanelVisible =
    fullscreenLessonsBeside &&
    courseLessonsFullscreenOpen &&
    Boolean(courseLessonsPanel);
  // The lock: on a phone held sideways in full screen, last in the top
  // right corner, with the buttons there one place further in.
  const phone = usePhone();
  const lockOffered = phone && fullscreen && landscapeOrientation;
  const lockScreen = (locked: boolean) => {
    // The lessons beside the video go with the other controls.
    if (locked && fullscreenCoursePanelVisible) onCourseLessonsToggle?.("side");
    controller.setScreenLocked(locked);
  };
  const mobileTimelineGeometry = scrubbing
    ? "max-sm:[&_[data-timeline-track]]:!h-0.75"
    : "max-sm:[&_[data-timeline-track]]:!h-0.5";
  const forcedMobileTimelineGeometry = mobileInteraction
    ? scrubbing
      ? "[&_[data-timeline-track]]:!h-0.75"
      : "[&_[data-timeline-track]]:!h-0.5"
    : "";

  // The seek-preview bar runs along the top edge, under this layer (and under the
  // full screen vignette layer), so the top vignette fades out while the bar is on
  // screen (PreviewLoadBar marks it data-shown; once a lesson's previews are all
  // here it shows no more) and comes back as the bar fades. On a phone a drag also
  // hides the buttons along the top (PersistentLearningPlayerHost), and the
  // vignette goes with them.
  const topVignetteHiddenClass = `[.video-shell:has([data-video-player-preview-bar][data-shown=true])_&]:opacity-0 [.video-shell:has([data-video-player-preview-bar][data-shown=true])_&]:delay-0 [.video-shell:has([data-video-player-preview-bar][data-shown=true])_&]:duration-150 ${scrubbing ? "max-[640px]:opacity-0 max-[640px]:delay-0 max-[640px]:duration-150" : ""}`;
  const mobileVignettes = (
    <>
      <div
        aria-hidden="true"
        data-mobile-player-vignette="top"
        className={`absolute inset-x-0 top-0 h-16 bg-[linear-gradient(180deg,color-mix(in_srgb,#05070b_50%,var(--accent)_4%)_0%,color-mix(in_srgb,#05070b_20%,var(--accent)_2%)_58%,transparent_100%)] transition-opacity delay-500 duration-300 motion-reduce:transition-none sm:hidden ${mobileInteraction ? "sm:!block" : ""} ${topVignetteHiddenClass}`}
      />
      <div
        aria-hidden="true"
        data-mobile-player-vignette="bottom"
        className={`absolute inset-x-0 bottom-0 h-18 bg-[linear-gradient(180deg,transparent_0%,color-mix(in_srgb,#05070b_20%,var(--accent)_2%)_42%,color-mix(in_srgb,#05070b_54%,var(--accent)_4%)_100%)] sm:hidden ${mobileInteraction ? "sm:!block" : ""}`}
      />
    </>
  );

  useLayoutEffect(() => {
    setTimelineHost(
      timelineAnchorRef.current?.closest<HTMLElement>(".video-shell") ?? null,
    );
  }, []);

  useEffect(() => {
    onMobileLandscapeFullscreenChange?.(fullscreenLessonsBeside);
  }, [fullscreenLessonsBeside, onMobileLandscapeFullscreenChange]);
  // Marks a wide screen's full screen with the lessons beside the video,
  // for the player sized by the page (LessonVideoPlayer): there it keeps the
  // screen's height, with the picture letterboxed in its narrower pane, so
  // its control bar stays at the foot of the screen.
  const wideLessonsBeside = fullscreenCoursePanelVisible && !mobileInteraction;
  useLayoutEffect(() => {
    if (!timelineHost) return undefined;
    markWideLessonsBeside(timelineHost, wideLessonsBeside);
    return () => markWideLessonsBeside(timelineHost, false);
  }, [timelineHost, wideLessonsBeside]);

  // In fullscreen on a touch device at landscape widths, the timeline sits
  // 44px up and the corner controls 64px up, which leaves 12px between the
  // track and the buttons above it (they used to touch).
  const timelineLayer = (
    <div
      data-player-timeline-wrap=""
      data-player-timeline-layer=""
      className={`${FULLSCREEN_LESSONS_SIZED_CLASS} pointer-events-none absolute inset-x-0 bottom-0 translate-y-1/2 z-80 overflow-visible max-sm:z-170 transition-[opacity,visibility] duration-200 ease-in-out motion-reduce:transition-none sm:inset-x-3 sm:bottom-16 sm:translate-y-0 ${EXPAND_MOTION_HIDDEN_CLASS} ${wideLessonsBeside ? "sm:!right-[calc(100%-var(--learning-fullscreen-video-width)+0.75rem)]" : ""} ${timelineDisplayed ? "visible opacity-100" : "invisible opacity-0"} ${visible ? "" : "[&_*]:!pointer-events-none"} ${mobileInteraction ? (mobileFullscreen ? (fullscreenCoursePanelVisible ? `!left-(--learning-fullscreen-video-offset-x) !right-auto !bottom-11 !z-170 !w-(--learning-fullscreen-video-width) !max-w-full !translate-x-0 !translate-y-0 !px-3 sm:!left-(--learning-fullscreen-video-offset-x) sm:!right-auto sm:!bottom-11 sm:!w-(--learning-fullscreen-video-width) sm:!translate-x-0 sm:!translate-y-0 sm:!px-3 ${QUARTER_TURN_TIMELINE_CLASS}` : `!left-(--player-fullscreen-edge) !right-(--player-fullscreen-edge) !bottom-11 !z-170 !w-auto !max-w-none !translate-x-0 !translate-y-0 !px-3 sm:!left-(--player-fullscreen-edge) sm:!right-(--player-fullscreen-edge) sm:!bottom-11 sm:!w-auto sm:!translate-x-0 sm:!translate-y-0 sm:!px-3 ${FULLSCREEN_EDGE_CLASS} ${QUARTER_TURN_TIMELINE_CLASS}`) : "!z-170 sm:!inset-x-0 sm:!bottom-2 sm:!translate-y-0") : ""}`}
      aria-hidden={visible ? undefined : true}
      inert={visible ? undefined : true}
    >
      <Timeline
        previewLayout={
          mobileInteraction || shortPlayer ? "centered-pill" : "follow-pill"
        }
        className={`${shortPlayer && !mobileInteraction ? (seekTimeOnly ? "[&_[data-video-player-preview-mode=pill]]:!bottom-5.5 [&_[data-video-player-preview-mode=pill]]:!mb-0 [&_[data-video-player-preview-mode=pill]>span+span]:hidden" : "[&_[data-video-player-preview-mode=pill]]:!bottom-17 [&_[data-video-player-preview-mode=pill]]:!mb-0") : ""} pointer-events-none overflow-visible [&_[role=slider]]:pointer-events-auto max-sm:[&_[role=slider]]:h-7 max-sm:[&_[data-video-player-preview-mode=pill]]:!bottom-8 max-sm:[&_[data-video-player-preview-mode=pill]]:!mb-0 max-sm:[&_[data-timeline-buffered-range]]:rounded-none max-sm:[&_[data-timeline-progress]]:rounded-none max-sm:[&_[data-timeline-track]]:rounded-none max-sm:[&_[data-timeline-track]]:!scale-y-100 max-sm:[&_[data-timeline-thumb]]:z-80 ${mobileTimelineGeometry} ${forcedMobileTimelineGeometry} ${mobileInteraction ? "[&_[role=slider]]:!h-7 [&_[data-video-player-preview-mode=pill]]:!bottom-8 [&_[data-video-player-preview-mode=pill]]:!mb-0 [&_[data-timeline-buffered-range]]:!rounded-none [&_[data-timeline-progress]]:!rounded-none [&_[data-timeline-track]]:!rounded-none [&_[data-timeline-thumb]]:!z-80" : ""}`}
      />
    </div>
  );

  const mobileSheetPanelClassName = mobileLandscapeFullscreen
    ? fullscreenCoursePanelVisible
      ? "[&&]:!rounded-b-none !inset-x-auto !right-auto !left-[calc(var(--learning-fullscreen-video-offset-x)+var(--learning-fullscreen-video-width)/2)] !w-[min(calc(var(--player-screen-height,100dvh)*1.2),var(--learning-fullscreen-video-width))] !-translate-x-1/2"
      : "[&&]:!rounded-b-none mx-auto max-w-[calc(var(--player-screen-height,100dvh)*1.2)]"
    : sheetPanelClassName;
  const mobileSheetPortalTarget = mobileLandscapeFullscreen
    ? mobileSettingsSheetHost
    : undefined;
  // On a phone the chapters button sits in the bottom-left corner, right
  // after the time.
  const mobileChaptersButton =
    chaptersKeyShown && mobileInteraction ? (
      <LessonChaptersSheetMenu
        // On the lesson page the sheet snaps like the course content
        // drawer: edge to edge, its top just above the video's bottom.
        // Fullscreen letterboxes the video inside the shell, so the
        // shell's bottom says nothing there and the sheet keeps its
        // own size.
        getSheetHeight={
          mobileFullscreen
            ? undefined
            : () => {
                const videoBottom =
                  timelineHost?.getBoundingClientRect().bottom;
                if (!Number.isFinite(videoBottom) || videoBottom! <= 0) {
                  return null;
                }
                return getPhoneLessonDrawerCollapsedSnapPoint(
                  window.innerHeight,
                  videoBottom,
                );
              }
        }
        mobileSheetPanelClassName={mobileSheetPanelClassName}
        mobileSheetPortalTarget={mobileSheetPortalTarget}
        // The app's own look unless the learner wants the theme's here.
        sheetTheme={
          layoutPreferences.chaptersThemeInSheet ? undefined : MINI_PLAYER_THEME
        }
        // A 32px circle, like the fullscreen button in the opposite corner.
        triggerClassName={getPlayerIconPillClass(mobileInteraction)
          .replace("!w-auto", "!w-8")
          .replaceAll("!px-2", "!px-0")}
      />
    ) : null;

  const mobileTimeCorner = (
    <div
      data-mobile-player-corner="time"
      data-preview-obscured={previewing ? "true" : "false"}
      className={`pointer-events-none absolute bottom-2.5 left-2 flex h-11 w-fit items-center transition-opacity duration-150 ease-out motion-reduce:transition-none sm:bottom-2.5 sm:left-3 sm:right-auto sm:h-auto ${mobileInteraction ? `sm:!h-11 ${mobileFullscreen ? `!bottom-16 !left-3 sm:!bottom-16 sm:!left-3 ${QUARTER_TURN_CORNER_CLASS}` : "sm:!left-2"}` : ""} ${
        fullscreenCoursePanelVisible && mobileInteraction
          ? "!static sm:!static"
          : ""
      } ${
        previewing
          ? `max-sm:pointer-events-none max-sm:opacity-0 ${mobileInteraction ? "sm:!pointer-events-none sm:!opacity-0" : ""}`
          : "max-sm:opacity-100"
      }`}
    >
      <div
        className={`pointer-events-auto flex items-center gap-1 sm:hidden ${mobileInteraction ? "sm:!flex" : ""}`}
      >
        <LessonTimeControl mobile />
        {mobileChaptersButton ? (
          <span
            data-player-control-hit-area="chapters"
            className="grid size-8 place-items-center rounded-full bg-(--video-player-control-surface) shadow-(--video-player-control-shadow)"
          >
            {mobileChaptersButton}
          </span>
        ) : null}
      </div>
      <div
        className={`pointer-events-auto hidden items-center gap-2 sm:flex ${mobileInteraction ? "sm:!hidden" : ""}`}
        data-player-desktop-start-controls=""
      >
        <PlayerControlSurface
          blurred
          cluster="playback"
          className="inline-flex size-10.5 items-center justify-center rounded-full p-[3px]"
        >
          <PlayButton className={PLAYER_INNER_CONTROL_CLASS} iconSize={23} />
        </PlayerControlSurface>
        {showLessonNavigation && !lessonNavigationHidden ? (
          <LessonNavigationPill
            canGoNext={canGoNext}
            canGoPrevious={canGoPrevious}
            nextLessonTitle={nextLessonTitle}
            previousLessonTitle={previousLessonTitle}
            onGoNext={onGoNext}
            onGoPrevious={onGoPrevious}
          />
        ) : null}
        {volumeKeyShown ? (
          <VolumeControl
            collapsible
            className={`[@media(pointer:coarse)]:!hidden ${PLAYER_SURFACE_CLASS} relative isolate h-10.5 !w-10.5 shrink-0 rounded-full p-1 before:pointer-events-none before:absolute before:inset-0 before:z-0 before:rounded-full before:bg-transparent before:transition-colors before:duration-150 before:ease-out before:content-[''] ${volumeOpenWidthClass} hover:before:bg-(--video-player-control-surface-hover) focus-within:before:bg-(--video-player-control-surface-hover) [&>*]:relative [&>*]:z-10 [&_.player-volume-slider]:!-my-1 [&_.player-volume-slider]:!h-10.5`}
            muteButtonClassName={`${PLAYER_INNER_CONTROL_CLASS} ${MOBILE_INVISIBLE_HIT_SURFACE_CLASS} !size-8.5 before:absolute before:-inset-1 before:content-['']`}
          />
        ) : null}
        {volumeKeyShown ? (
          // A touch screen wider than a phone (a tablet): the speaker sits
          // where the desktop one does, but a tap opens the slider, as on a
          // phone, instead of muting.
          <span
            className={`${PLAYER_SURFACE_CLASS} relative isolate hidden h-10.5 w-10.5 shrink-0 items-center rounded-full p-1 transition-[width] duration-200 ease-out [@media(pointer:coarse)]:inline-flex [&:has([data-volume-pill=open])]:!w-31.5 [&_[data-volume-pill=open]]:!bg-transparent [&_[data-volume-pill=open]]:!shadow-none`}
            data-tablet-volume-control=""
          >
            <LessonVolumePill
              buttonClassName={`${PLAYER_INNER_CONTROL_CLASS} ${MOBILE_INVISIBLE_HIT_SURFACE_CLASS} !size-8.5 before:-inset-y-1.25 before:-right-0.5 before:-left-2`}
            />
          </span>
        ) : null}
        <LessonTimeControl />
      </div>
    </div>
  );

  const mobileFullscreenCorner = (
    <div
      data-mobile-player-corner="fullscreen"
      data-preview-obscured={previewing ? "true" : "false"}
      className={`pointer-events-auto absolute bottom-2.5 right-2 z-60 transition-opacity duration-150 ease-out motion-reduce:transition-none sm:hidden ${mobileInteraction ? `sm:!block ${mobileFullscreen ? `!bottom-16 !right-3 sm:!bottom-16 sm:!right-3 ${QUARTER_TURN_CORNER_CLASS}` : ""}` : ""} ${
        fullscreenCoursePanelVisible && mobileInteraction
          ? "!static sm:!static"
          : ""
      } ${
        previewing
          ? `max-sm:pointer-events-none max-sm:opacity-0 ${mobileInteraction ? "sm:!pointer-events-none sm:!opacity-0" : ""}`
          : "max-sm:opacity-100"
      }`}
    >
      <div className="inline-flex items-center gap-1.5">
        {lessonsKeyShown && onCourseLessonsToggle ? (
          <CourseLessonsButton
            open={
              mobileLandscapeFullscreen
                ? courseLessonsFullscreenOpen
                : courseLessonsDrawerOpen
            }
            onToggle={() =>
              onCourseLessonsToggle(
                mobileLandscapeFullscreen ? "side" : "drawer",
              )
            }
            sidePanel={mobileLandscapeFullscreen}
            opensFromBottom={
              !mobileLandscapeFullscreen && courseLessonsBottomSheet
            }
          />
        ) : null}
        <CircularFullscreenButton />
      </div>
    </div>
  );

  const bottomCornerControlsLayer = (
    <div
      data-player-bottom-corner-controls-layer=""
      className={`pointer-events-none absolute z-180 text-white transition-[opacity,visibility] duration-200 ease-in-out motion-reduce:transition-none ${EXPAND_MOTION_HIDDEN_CLASS} ${
        mobileFullscreen ? MOBILE_FULLSCREEN_FRAME_CLASS : "inset-0"
      } ${
        visible
          ? "visible opacity-100"
          : "invisible opacity-0 [&_*]:!pointer-events-none"
      }`}
      style={getPlayerThemeStyle(playerTheme)}
      aria-hidden={visible ? undefined : true}
      inert={visible ? undefined : true}
    >
      {mobileTimeCorner}
      {mobileFullscreenCorner}
    </div>
  );

  const fullscreenBottomControlsLayer = (
    <div
      data-player-fullscreen-bottom-controls=""
      className={`${FULLSCREEN_LESSONS_SIZED_CLASS} pointer-events-none absolute bottom-15 sm:bottom-16 ${QUARTER_TURN_CORNER_CLASS} left-(--learning-fullscreen-video-offset-x) z-180 flex h-11 w-(--learning-fullscreen-video-width) max-w-full items-center justify-between px-3 text-white transition-[opacity,visibility] duration-200 ease-in-out motion-reduce:transition-none ${
        visible
          ? "visible opacity-100"
          : "invisible opacity-0 [&_*]:!pointer-events-none"
      }`}
      style={getPlayerThemeStyle(playerTheme)}
      aria-hidden={visible ? undefined : true}
      inert={visible ? undefined : true}
    >
      {mobileTimeCorner}
      {mobileFullscreenCorner}
    </div>
  );

  // On desktop, fullscreen sits in the same pill as autoplay and settings.
  // The circular settings variant is a single round button, so it keeps the
  // separate fullscreen button.
  const actionsAtTop = desktopLayout && desktopEndControlsStage >= 1;
  const lessonsAtTop = desktopLayout && desktopEndControlsStage >= 2;
  const actionsInBottomRow = desktopLayout && !actionsAtTop;
  const fullscreenInActionsPill =
    actionsInBottomRow && !circularSettingsControl;
  // Only for the lesson page's own row, which the 607px above is measured on.
  const staticActionsPlacement =
    !hydrated &&
    !mobileInteraction &&
    autoplayInBar &&
    showLessonNavigation &&
    !circularSettingsControl &&
    Boolean(onCourseLessonsToggle);
  const renderPlayerActions = (inBottomRow: boolean) => (
    <PlayerControlSurface
      cluster="player-actions"
      holdsAutoplay={autoplayInBar}
      className={`video-player-pill relative isolate flex h-8 items-center gap-1 rounded-full !bg-transparent p-0 !shadow-none before:pointer-events-none before:absolute before:inset-0 before:z-0 before:rounded-full before:bg-(--video-player-control-surface) before:shadow-(--video-player-control-shadow) before:content-[''] [&>*]:relative [&>*]:z-10 max-sm:before:hidden sm:h-10.5 sm:p-[3px] ${mobileInteraction ? "sm:!h-8 sm:!p-0 sm:before:hidden" : ""} ${circularSettingsControl ? "!size-9 !rounded-full !p-0 !justify-center sm:!size-9 sm:!p-0 [&>div]:!size-9 [&>div>button]:!size-9" : ""}`}
    >
      {/* First in the corner: tapped, it opens into a pill with the
          volume slider that grows to the left. */}
      {volumeKeyShown ? (
        <span
          className={`inline-flex sm:hidden ${mobileInteraction ? "sm:!inline-flex" : ""}`}
          data-mobile-volume-control=""
        >
          <LessonVolumePill
            buttonClassName={`${getPlayerIconPillClass(mobileInteraction)} before:-inset-y-1.5 before:-right-0.5 before:-left-1`}
          />
        </span>
      ) : null}
      {autoplayInBar ? (
        <AutoplayToggle
          enabled={autoplayEnabled}
          mobileInteraction={mobileInteraction}
          onEnabledChange={onAutoplayEnabledChange}
        />
      ) : null}
      {showSettingsControl ? (
        <SettingsMenu
          includePictureInPicture={!audioOnly}
          mobilePresentation={settingsPresentation}
          forceSheet={desktopSettingsAsSheet}
          mobileSheetPanelClassName={mobileSheetPanelClassName}
          mobileSheetPortalTarget={mobileSheetPortalTarget}
          // In full screen on a phone the sheet can be pulled up to fill the
          // screen, so a long list can be shown in full.
          mobileSheetExpandable={mobileFullscreen}
          mobileSheetStyle={
            desktopSettingsSheet && !mobileInteraction
              ? {
                  // The theme fixes the panel radius from this variable.
                  ["--video-player-menu-radius" as string]:
                    desktopSettingsSheet.bottomRadius,
                  bottom: desktopSettingsSheet.bottom,
                  left: desktopSettingsSheet.left,
                  right: "auto",
                  width: desktopSettingsSheet.width,
                }
              : undefined
          }
          triggerClassName={cn(
            getPlayerIconPillClass(mobileInteraction, circularSettingsControl),
            circularSettingsControl &&
              "!inline-flex !size-9 !w-9 !items-center !justify-center !p-0 !rounded-full !leading-none [&>svg]:!block [&>svg]:!shrink-0",
          )}
          advanced={getAdvancedSettings({
            preferences: layoutPreferences,
            themed: playerTheme.id !== "youtube",
            lessonsShortcut: getRightPanelShortcutLabel(shortcutPlatform),
            hasLessons: Boolean(onCourseLessonsToggle),
            hasChapters,
            hasLessonNavigation: lessonNavigationOffered,
            hasMinimize: Boolean(onMinimize),
            icons: playerTheme.icons,
            mobileInteraction,
          })}
          toggles={
            autoplayInSettings || showAmbientControl
              ? [
                  ...(autoplayInSettings
                    ? [
                        {
                          id: "autoplay",
                          label: "Autoplay",
                          description: "Play the next lesson",
                          icon: <AutoplayIcon size={20} active />,
                          checked: autoplayEnabled,
                          onCheckedChange: onAutoplayEnabledChange,
                        },
                      ]
                    : []),
                  ...(showAmbientControl
                    ? [
                        {
                          id: "ambient",
                          label: "Ambient mode",
                          description: "Glow around the player",
                          icon: <AmbientModeIcon enabled={ambientEnabled} />,
                          checked: ambientEnabled,
                          onCheckedChange: onAmbientEnabledChange,
                        },
                      ]
                    : []),
                ]
              : undefined
          }
          side={inBottomRow ? "top" : "bottom"}
          onQualityChange={rememberQualityChoice}
          onThemeChange={rememberThemeChoice}
          onThemePreview={previewPlayerTheme}
        />
      ) : null}
      {inBottomRow && !circularSettingsControl ? (
        <FullscreenButton
          className={getPlayerIconPillClass(mobileInteraction)}
          iconSize={22}
        />
      ) : null}
    </PlayerControlSurface>
  );

  const desktopLessonsButton =
    lessonsKeyShown && onCourseLessonsToggle ? (
      <div
        // Where the open volume slider would run the time into this button,
        // the button fades away while the slider is out (hovered, or focused
        // from the keyboard) and fades back when it closes.
        className={`relative isolate z-10 shrink-0 transition-opacity duration-200 ease-out motion-reduce:transition-none ${
          volumeCrowdsLessons && !lessonsAtTop
            ? "[.video-shell:has(.player-volume-group:is(:hover,:focus-within))_&]:pointer-events-none [.video-shell:has(.player-volume-group:is(:hover,:focus-within))_&]:opacity-0"
            : ""
        }`}
        data-player-desktop-lessons=""
      >
        <CourseLessonsButton
          open={
            fullscreen
              ? courseLessonsFullscreenOpen
              : courseLessonsSidePanel
                ? courseLessonsOpen
                : courseLessonsDrawerOpen
          }
          onToggle={() =>
            onCourseLessonsToggle(courseLessonsSidePanel ? "side" : "drawer")
          }
          // The page's lesson column answers the second press and hold; in
          // full screen the lessons open beside the video instead, by a press.
          secondPressHold={
            fullscreenLessonsBeside ? undefined : courseLessonsSecondPressHold
          }
          shortcutLabel={courseLessonsShortcutLabel}
          sidePanel={courseLessonsSidePanel}
          opensFromBottom={!courseLessonsSidePanel && courseLessonsBottomSheet}
          compact={lessonsAtTop && desktopTopRowCompactLevel >= 2}
          textSize="sm"
          scrollportId={
            courseLessonsSidePanel
              ? "learning-course-curriculum-scrollport"
              : "lesson-drawer-curriculum-scrollport"
          }
        />
      </div>
    ) : null;

  const hasLessonsButton = lessonsKeyShown;
  // Re-measured whenever the player or the pills beside the time change
  // width: dragging the sidebar or the course content, a longer time, a
  // lesson with or without the Lessons button.
  useLayoutEffect(() => {
    const frame = controlFrameRef.current;
    if (!desktopLayout || !frame || !timelineHost) {
      setDesktopEndControlsStage(0);
      setDesktopTopRowCompactLevel(0);
      setDesktopSettingsSheet(null);
      setVolumeCrowdsLessons(false);
      return undefined;
    }
    if (!showLessonNavigation) lessonNavigationWidthRef.current = 0;
    const measure = () => {
      const stage = measureDesktopEndControlsStage(
        timelineHost,
        frame,
        actionsWithFullscreenWidthRef,
        lessonNavigationWidthRef,
        lessonsFullWidthRef,
      );
      setDesktopEndControlsStage(stage);
      const sheet =
        frame.clientHeight < DESKTOP_SETTINGS_POPOVER_MIN_PLAYER_HEIGHT
          ? measureDesktopSettingsSheetPlacement(timelineHost)
          : null;
      setDesktopSettingsSheet((current) =>
        current?.bottom === sheet?.bottom &&
        current?.bottomRadius === sheet?.bottomRadius &&
        current?.left === sheet?.left &&
        current?.width === sheet?.width
          ? current
          : sheet,
      );
      setVolumeCrowdsLessons(measureVolumeCrowdsLessons(timelineHost));
      setDesktopTopRowCompactLevel(
        measureDesktopTopRowCompactLevel(
          timelineHost,
          frame,
          stage,
          chaptersFullWidthRef,
          lessonsFullWidthRef,
        ),
      );
    };
    measure();
    if (typeof ResizeObserver !== "function") return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(frame);
    const start = timelineHost.querySelector(
      "[data-player-desktop-start-controls]",
    );
    if (start) observer.observe(start);
    return () => observer.disconnect();
  }, [
    desktopLayout,
    desktopEndControlsStage,
    desktopTopRowCompactLevel,
    volumeCrowdsLessons,
    hasChapters,
    chaptersKeyShown,
    volumeKeyShown,
    autoplayInBar,
    showLessonNavigation,
    timelineHost,
    hasLessonsButton,
  ]);

  const chaptersPanel =
    hasChapters && !mobileInteraction ? (
      <LessonChaptersPanel
        id={chaptersPanelId}
        open={chaptersOpen}
        lessonTitle={lessonTitle}
        placement={chaptersSideHost ? "side" : "player"}
        onClose={() => setChaptersRequested(false)}
      />
    ) : null;

  return (
    <>
      {timelineHost && mobileLandscapeFullscreen
        ? createPortal(
            <div
              ref={setMobileSettingsSheetHost}
              data-learning-mobile-settings-sheet-host=""
              className="pointer-events-none absolute inset-0 z-200 overflow-hidden"
            />,
            timelineHost,
          )
        : null}
      {timelineHost && fullscreenCoursePanelVisible
        ? createPortal(courseLessonsPanel, timelineHost)
        : null}
      {/* A phone beside its lessons gets a bottom row of its own; a wide
          screen keeps the player's control bar, which shrinks with the
          video. */}
      {timelineHost && fullscreenCoursePanelVisible && mobileInteraction
        ? createPortal(fullscreenBottomControlsLayer, timelineHost)
        : null}
      {timelineHost && !(fullscreenCoursePanelVisible && mobileInteraction)
        ? createPortal(bottomCornerControlsLayer, timelineHost)
        : null}
      {chaptersPanel && (chaptersSideHost ?? timelineHost)
        ? createPortal(
            chaptersPanel,
            (chaptersSideHost ?? timelineHost) as HTMLElement,
          )
        : null}
      {timelineHost && mobileFullscreen
        ? createPortal(
            <div
              aria-hidden="true"
              data-mobile-player-fullscreen-vignette-layer=""
              className={`${FULLSCREEN_LESSONS_SIZED_CLASS} pointer-events-none absolute inset-y-0 z-20 ${
                fullscreenCoursePanelVisible
                  ? "left-(--learning-fullscreen-video-offset-x) w-(--learning-fullscreen-video-width)"
                  : "left-0 right-0"
              }`}
              style={getPlayerThemeStyle(playerTheme)}
            >
              {mobileVignettes}
            </div>,
            timelineHost,
          )
        : null}
      {onMinimize && minimizeKeyShown ? (
        <div
          className={cn(
            "pointer-events-none absolute inset-0 z-50 text-white transition-[opacity,visibility] duration-200 ease-in-out motion-reduce:transition-none",
            EXPAND_MOTION_HIDDEN_CLASS,
            minimizeVisible
              ? "visible opacity-100"
              : "invisible opacity-0 [&_*]:!pointer-events-none",
            controlsSuppressed && "transition-none",
          )}
          aria-hidden={minimizeVisible ? undefined : true}
          inert={minimizeVisible ? undefined : true}
          data-video-player-control-layer=""
          data-learning-player-minimize-layer=""
        >
          <div
            className={
              mobileFullscreen
                ? fullscreenCoursePanelVisible
                  ? "absolute inset-0"
                  : `absolute ${MOBILE_FULLSCREEN_FRAME_CLASS}`
                : "absolute inset-0"
            }
          >
            <LessonPlayerMinimizeControl
              icon={<MinimizeIcon size={22} />}
              mobileFullscreen={mobileFullscreen}
              onMinimize={onMinimize}
            />
          </div>
        </div>
      ) : null}
      {lockOffered || screenLocked ? (
        <ScreenLock
          locked={screenLocked}
          onLockedChange={lockScreen}
          visible={visible}
          fullscreen={fullscreen}
          // Lined up with the frame of the buttons beside it, which ends at
          // the picture's own edge while the lessons are open there.
          className={`absolute! z-40 ${
            fullscreenCoursePanelVisible
              ? "top-px right-0.75"
              : `top-1.75 right-[calc(var(--player-fullscreen-edge)+3px)] ${FULLSCREEN_EDGE_CLASS}`
          }`}
        />
      ) : null}
      <div
        className={`pointer-events-none absolute inset-0 ${settingsOpen ? "z-180" : "z-30"} text-white transition-[opacity,visibility] duration-200 ease-in-out motion-reduce:transition-none ${EXPAND_MOTION_HIDDEN_CLASS} ${
          visible
            ? "visible opacity-100"
            : `invisible opacity-0 [&_*]:!pointer-events-none ${
                controlsSuppressed ? "transition-none" : ""
              }`
        }`}
        aria-hidden={visible ? undefined : true}
        inert={visible ? undefined : true}
        data-video-player-control-layer=""
        data-lesson-player-controls=""
      >
        <span ref={timelineAnchorRef} hidden />
        {timelineHost
          ? createPortal(timelineLayer, timelineHost)
          : timelineLayer}
        <div
          className={`${
            mobileFullscreen
              ? fullscreenCoursePanelVisible
                ? "absolute inset-0"
                : `absolute ${MOBILE_FULLSCREEN_FRAME_CLASS}`
              : "absolute inset-0"
          } ${staticActionsPlacement ? "@container/player-controls" : ""}`}
          ref={controlFrameRef}
          data-player-control-frame=""
          data-player-mobile-fullscreen-frame={
            mobileFullscreen ? "true" : undefined
          }
        >
          {!mobileFullscreen ? mobileVignettes : null}
          {lessonTitle &&
          fullscreen &&
          !mobileInteraction &&
          onCourseLessonsToggle ? (
            <LessonTopTitle
              title={lessonTitle}
              lessonIndex={lessonIndex}
              totalLessons={totalLessons}
              onOpenLessons={() =>
                onCourseLessonsToggle(
                  courseLessonsSidePanel ? "side" : "drawer",
                )
              }
            />
          ) : null}

          {/* The zoom the picture is at, when it is zoomed: always at the top
              in the middle of the video, whatever else is up there. */}
          <div className="pointer-events-none absolute top-2 left-1/2 z-10 -translate-x-1/2">
            <ZoomLevelIndicator />
          </div>

          <div
            className={`pointer-events-auto absolute right-2 top-2 flex items-center gap-2 ${mobileFullscreen ? "!left-auto !right-3 sm:!left-auto sm:!right-3" : ""}`}
            data-player-fullscreen-swipe-top-zone=""
          >
            {chaptersKeyShown && !mobileInteraction ? (
              <LessonChaptersToggleButton
                open={chaptersOpen}
                panelId={chaptersPanelId}
                compact={desktopLayout && desktopTopRowCompactLevel >= 1}
                className={`${MOBILE_TEXT_PILL_HIT_CLASS} h-9.5 px-3.5 py-[3px] !text-sm before:inset-0`}
                onToggle={() => setChaptersRequested((requested) => !requested)}
              />
            ) : null}
            {lessonsAtTop ? desktopLessonsButton : null}
            {desktopLayout && !actionsAtTop ? null : (
              <span
                className={
                  staticActionsPlacement ? STATIC_ACTIONS_TOP_CLASS : "contents"
                }
              >
                {showSettingsControl || autoplayInBar || mobileInteraction
                  ? renderPlayerActions(false)
                  : null}
              </span>
            )}
            {lockOffered ? (
              // The lock's place: it stands by itself, as it stays when
              // these buttons go.
              <span
                aria-hidden="true"
                className={mobileFullscreen ? "w-8" : "w-17"}
              />
            ) : null}
          </div>

          {!mobileInteraction ? (
            <div
              data-player-desktop-end-controls=""
              className="pointer-events-auto absolute right-2 bottom-2.5 hidden items-center gap-2 sm:flex"
            >
              {lessonsAtTop ? null : desktopLessonsButton}
              {actionsInBottomRow || staticActionsPlacement ? (
                <span
                  className={
                    staticActionsPlacement
                      ? STATIC_ACTIONS_BOTTOM_CLASS
                      : "contents"
                  }
                >
                  {renderPlayerActions(true)}
                </span>
              ) : null}
              {fullscreenInActionsPill ? null : (
                <span
                  className={
                    staticActionsPlacement
                      ? STATIC_FULLSCREEN_CORNER_CLASS
                      : "contents"
                  }
                >
                  <CircularFullscreenButton desktop />
                </span>
              )}
            </div>
          ) : null}

          {!timelineHost && !fullscreenCoursePanelVisible
            ? mobileTimeCorner
            : null}
          {!timelineHost && !fullscreenCoursePanelVisible
            ? mobileFullscreenCorner
            : null}
        </div>
      </div>
    </>
  );
}

export interface LessonCentralControlsProps {
  canGoNext: boolean;
  canGoPrevious: boolean;
  nextLessonTitle?: string;
  previousLessonTitle?: string;
  showLessonNavigation?: boolean;
  controlsSuppressed?: boolean;
  /**
   * The lesson's end screen is up: the controls stay with it, as the
   * timeline and the bottom row do, for Replay and the next lesson.
   */
  endScreenOpen?: boolean;
  onGoNext: () => void;
  onGoPrevious: () => void;
}

/**
 * The buttons and the loader share the middle of the picture, so they never
 * show together. The loader's wait (play asked for, first frame, a stall)
 * is wider than `loading` below, and it shows or hides on its own timer.
 */
const SPINNER_SHOWN_HIDES_CLASS =
  "in-[:has(>[data-video-player-buffering-visible=true])]:invisible in-[:has(>[data-video-player-buffering-visible=true])]:opacity-0 in-[:has(>[data-video-player-buffering-visible=true])]:transition-none";

export function LessonCentralControls({
  canGoNext,
  canGoPrevious,
  nextLessonTitle,
  previousLessonTitle,
  showLessonNavigation = true,
  controlsSuppressed = false,
  endScreenOpen = false,
  onGoNext,
  onGoPrevious,
}: LessonCentralControlsProps) {
  const controller = usePlayerController();
  // The loader's own state as well as the rule it follows (isLoaderUp): it
  // outlasts the media being ready by a moment on a lesson just opened (next
  // and previous lesson), and the button must not come back under it.
  const loaderVisible = useLoaderVisible(controller);
  const { mediaLoading, controlsVisible, screenLocked, scrubbing } =
    usePlayerState(
      ({ media, ui }) => ({
        mediaLoading: isLoaderUp(media),
        controlsVisible: ui.controlsVisible,
        screenLocked: ui.screenLocked,
        scrubbing: ui.scrubbing,
      }),
      (left, right) =>
        left.mediaLoading === right.mediaLoading &&
        left.controlsVisible === right.controlsVisible &&
        left.screenLocked === right.screenLocked &&
        left.scrubbing === right.scrubbing,
    );
  const loading = mediaLoading || loaderVisible;
  const tapToPlay = useTapToPlay();
  const mobileInteraction = usePlayerMobileInteraction();
  const { hiddenPlayerControls } = usePlayerLayoutPreferences();
  const lessonNavigationShown =
    showLessonNavigation && !hiddenPlayerControls.includes("lesson-navigation");
  // A drag on the timeline shows the moment over the whole picture; the
  // play and lesson buttons in its middle step aside for it, and for "Tap
  // to play", which stands in the same place.
  const visible =
    !controlsSuppressed &&
    !loading &&
    !tapToPlay &&
    !screenLocked &&
    (controlsVisible || endScreenOpen) &&
    !scrubbing;

  // Shown in the phone layout and on any device with a touch screen (a
  // tablet, a touch screen laptop), where a tap on the picture only brings
  // the controls up: the play button in the middle is the one in reach.
  return (
    <div
      className={`pointer-events-none absolute inset-0 z-20 hidden place-items-center transition-[opacity,visibility] duration-200 ease-in-out max-sm:grid [@media(any-pointer:coarse)]:grid ${EXPAND_MOTION_HIDDEN_CLASS} ${mobileInteraction ? "sm:!grid" : ""} ${SPINNER_SHOWN_HIDES_CLASS} ${
        visible
          ? "visible opacity-100"
          : `invisible opacity-0 [&_*]:!pointer-events-none ${
              controlsSuppressed || loading ? "transition-none" : ""
            }`
      }`}
      aria-hidden={visible ? undefined : true}
      inert={visible ? undefined : true}
      data-video-player-control-layer=""
      data-lesson-central-controls=""
      data-player-loading={loading ? "true" : undefined}
    >
      <div className="pointer-events-auto flex items-center gap-6">
        {lessonNavigationShown ? (
          <CentralLessonNavigationButton
            direction="previous"
            disabled={!canGoPrevious}
            lessonTitle={previousLessonTitle}
            titleShown={!endScreenOpen}
            onClick={onGoPrevious}
          />
        ) : null}
        <PlayerControlSurface
          cluster="mobile-play"
          className="grid size-15.5 place-items-center rounded-full !border-0 p-0 backdrop-blur-none"
        >
          <PlayButton
            className={`${MOBILE_INVISIBLE_HIT_SURFACE_CLASS} ${PLAYER_INNER_CONTROL_CLASS} !size-15.5`}
            hideControlsOnPlay
            iconSize={29}
          />
        </PlayerControlSurface>
        {lessonNavigationShown ? (
          <CentralLessonNavigationButton
            direction="next"
            disabled={!canGoNext}
            lessonTitle={nextLessonTitle}
            titleShown={!endScreenOpen}
            onClick={onGoNext}
          />
        ) : null}
      </div>
    </div>
  );
}
