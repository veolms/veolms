import "../../learning/learning-feature.css";
import { DownloadSimpleIcon as DownloadSimple } from "@phosphor-icons/react/DownloadSimple";
import {
  ShakaVideoEngine,
  usePlayerController,
  usePlayerState,
  VideoPlayer,
  type PlayerController,
  type VideoSource,
} from "@veolms/video-player";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";

import { cn } from "../../lib/utils";
import {
  useHaptics,
  useNativeMediaScreenHandlers,
  useNativeMediaVolume,
} from "../../native-bridge";
import {
  LessonCentralControls,
  LessonPlayerControls,
} from "../../learning/player/LessonPlayerControls";
import { LearningMiniPlayerBufferingIndicator } from "../../learning/player/learningMiniPlayerBufferingIndicator";
import { useLearningPlayerTheme } from "../../learning/player/useLearningPlayerTheme";

export interface FileVideoPlayerProps {
  /** The video file: a chat or support link, an attachment URL, a blob. */
  src: string;
  /** Its type (an MP4 when unknown). */
  mimeType?: string | null;
  /** Its name, for the settings and screen readers. */
  title: string;
  poster?: string;
  autoPlay?: boolean;
  /** Where the download button saves it from; no button without one. */
  downloadUrl?: string | null;
  className?: string;
  /** The player's keys (Space, the arrows); off where a text box beside it
   *  needs them. */
  keyboardEnabled?: boolean;
  /** The file could not be played. */
  onError?: (error: Error) => void;
  /**
   * A stream to play instead of the file at `src` (a protected HLS stream
   * with its segment token, as a course trailer's).
   */
  source?: VideoSource;
  /**
   * Fill the box it is placed in, whatever its shape, instead of the
   * player's own 16:9 (a chat video in a frame cut to the video's shape;
   * an upright phone video was drawn tiny inside a 16:9 player).
   */
  fillFrame?: boolean;
  /** False: no settings button (a chat's videos). */
  showSettings?: boolean;
  /**
   * The page draws the controls and answers taps, drags and the up, down and
   * M keys itself (the chat's viewer on a phone held sideways). It may change
   * while the video plays on.
   */
  pageControls?: boolean;
  /** The player, for a page with its own controls; null once it is gone. */
  onController?: (controller: PlayerController | null) => void;
}

// J and L seek 10 seconds back and forward (K plays and pauses), as on
// YouTube; only theater mode and picture-in-picture are left out.
const SHORTCUTS = {
  toggleTheaterMode: false,
  togglePictureInPicture: false,
} as const;
const PAGE_CONTROLS_SHORTCUTS = {
  ...SHORTCUTS,
  volumeUp: false,
  volumeDown: false,
  toggleMute: false,
} as const;
const noop = () => undefined;
const createEngine = () => new ShakaVideoEngine();

/**
 * Narrower than this, the desktop bar cannot hold play, volume, the time,
 * settings and fullscreen in one row: settings jumped to the top corner and
 * fullscreen ran into the time (an upright phone video in a chat on a
 * laptop). Such a player takes the phone's controls, made for a narrow
 * frame, whatever the screen, as the home page's hero video does.
 */
const NARROW_PLAYER_WIDTH = 384;

/** Whether the player is narrower than NARROW_PLAYER_WIDTH. */
function useNarrowPlayer(box: RefObject<HTMLDivElement | null>) {
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    // The player's own box, which in full screen becomes the screen.
    const shell = box.current?.firstElementChild;
    if (!shell || typeof ResizeObserver === "undefined") return;
    const measure = () =>
      setNarrow(shell.getBoundingClientRect().width < NARROW_PLAYER_WIDTH);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(shell);
    return () => observer.disconnect();
  }, [box]);
  return narrow;
}

/**
 * A single video file (a chat or support attachment, a video in a post)
 * played by the lesson page's player, with its controls, theme, keys and
 * gestures. What belongs to a course is left out (previous and next,
 * autoplay, the lessons list, ambient mode). The file is handed to the
 * video element as it is, so the browser fetches it in byte ranges as it
 * plays (object storage answers ranges), never all of it at once.
 */
export default function FileVideoPlayer({
  src,
  mimeType,
  title,
  poster,
  autoPlay = false,
  downloadUrl,
  className,
  keyboardEnabled = true,
  onError,
  source: streamSource,
  fillFrame = false,
  showSettings = true,
  pageControls = false,
  onController,
}: FileVideoPlayerProps) {
  const theme = useLearningPlayerTheme();
  const source = useMemo<VideoSource>(
    () =>
      streamSource ?? {
        id: src,
        src,
        kind: "file",
        // A type the browser says it plays: Shaka then hands the file to the
        // video element, which reads it in ranges. Chrome plays a MOV or an
        // MKV but claims neither type, and Shaka took such a file for a
        // stream it could not read; the element finds out what it really is.
        type: /^video\/(mp4|webm)$/.test(mimeType ?? "")
          ? mimeType!
          : "video/mp4",
      },
    [src, mimeType, streamSource],
  );

  const boxRef = useRef<HTMLDivElement>(null);
  const narrow = useNarrowPlayer(boxRef);
  const nativeScreenHandlers = useNativeMediaScreenHandlers();
  const nativeVolume = useNativeMediaVolume();
  const haptic = useHaptics();

  return (
    // Its sound is its own, not the lesson player's saved "muted" (see
    // playerThemes.css).
    <div ref={boxRef} data-player-own-mute="" className="contents">
      <VideoPlayer
        source={source}
        poster={poster}
        theme={theme}
        engine="shaka"
        engineFactory={createEngine}
        autoPlay={autoPlay}
        keyboardEnabled={keyboardEnabled}
        onPlayerError={onError}
        shortcuts={pageControls ? PAGE_CONTROLS_SHORTCUTS : SHORTCUTS}
        // The arrow keys' step (a double tap there is the page's own).
        seekIntervalSeconds={pageControls ? 5 : undefined}
        emptyTapBehavior={pageControls ? "none" : "responsive"}
        fullscreenSwipe={!pageControls}
        swipeAdjustments={pageControls ? "off" : "fullscreen"}
        playbackFeedback={pageControls ? false : undefined}
        interactionMode={narrow || pageControls ? "mobile" : "responsive"}
        keepControlsVisibleUntilFirstPlay={!autoPlay}
        {...nativeScreenHandlers}
        // The app dims its screen only for a video in its own full screen,
        // which such a page is not: the picture itself is dimmed.
        systemBrightness={
          pageControls ? undefined : nativeScreenHandlers.systemBrightness
        }
        systemVolume={nativeVolume}
        onHaptic={haptic}
        ariaLabel={`Video: ${title}`}
        // A menu never wider than the player (18rem in a narrow one ran
        // past its left edge), its rows narrowing with it.
        className={cn(
          "size-full [&_[data-video-player-menu-panel]]:max-w-[calc(100%-1rem)] [&_[role=menu]>div]:min-w-0!",
          className,
        )}
        playerClassName={cn(
          "!shadow-none",
          fillFrame && "!aspect-auto h-full",
          pageControls && "rounded-none!",
        )}
        centralControl={
          pageControls ? (
            false
          ) : (
            <LessonCentralControls
              showLessonNavigation={false}
              canGoNext={false}
              canGoPrevious={false}
              onGoNext={noop}
              onGoPrevious={noop}
            />
          )
        }
        controls={
          pageControls ? (
            false
          ) : (
            <LessonPlayerControls
              showSettingsControl={showSettings}
              showAutoplayControl={false}
              showLessonNavigation={false}
              showAmbientControl={false}
              settingsPresentation="popover"
              ambientEnabled={false}
              autoplayEnabled={false}
              canGoNext={false}
              canGoPrevious={false}
              lessonTitle={title}
              onAmbientEnabledChange={noop}
              onAutoplayEnabledChange={noop}
              onGoNext={noop}
              onGoPrevious={noop}
            />
          )
        }
        overlays={
          <>
            {downloadUrl ? (
              <PlayerDownloadButton url={downloadUrl} name={title} />
            ) : null}
            {onController ? (
              <ControllerFor onController={onController} />
            ) : null}
          </>
        }
        bufferingIndicator={<LearningMiniPlayerBufferingIndicator />}
      />
    </div>
  );
}

function ControllerFor({
  onController,
}: {
  onController: (controller: PlayerController | null) => void;
}) {
  const controller = usePlayerController();
  useEffect(() => {
    onController(controller);
    return () => onController(null);
  }, [controller, onController]);
  return null;
}

/** Download, in the top corner, shown and hidden with the controls. */
function PlayerDownloadButton({ url, name }: { url: string; name: string }) {
  const visible = usePlayerState(({ ui }) => ui.controlsVisible);
  return (
    <a
      href={url}
      download={name}
      aria-label={`Download ${name}`}
      title="Download"
      data-player-control-hit-area="download"
      className={cn(
        "pointer-events-auto absolute top-2 right-2 z-40 inline-flex size-9.5 items-center justify-center rounded-full bg-(--video-player-control-surface) text-(--video-player-control-text) transition-opacity duration-150 hover:bg-(--video-player-control-surface-hover) focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-(--video-player-control-text)",
        visible ? "opacity-100" : "pointer-events-none opacity-0",
      )}
      onClick={(event) => event.stopPropagation()}
    >
      <DownloadSimple size={19} weight="bold" />
    </a>
  );
}
