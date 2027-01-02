import { ArrowLeftIcon as ArrowLeft } from "@phosphor-icons/react/ArrowLeft";
import { ArrowsInSimpleIcon as ArrowsInSimple } from "@phosphor-icons/react/ArrowsInSimple";
import { ArrowsOutSimpleIcon as ArrowsOutSimple } from "@phosphor-icons/react/ArrowsOutSimple";
import { CaretLeftIcon as CaretLeft } from "@phosphor-icons/react/CaretLeft";
import { CaretRightIcon as CaretRight } from "@phosphor-icons/react/CaretRight";
import { CaretUpIcon as CaretUp } from "@phosphor-icons/react/CaretUp";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { DownloadSimpleIcon as DownloadSimple } from "@phosphor-icons/react/DownloadSimple";
import { FastForwardIcon as FastForward } from "@phosphor-icons/react/FastForward";
import { PauseIcon as Pause } from "@phosphor-icons/react/Pause";
import { PlayIcon as Play } from "@phosphor-icons/react/Play";
import { RewindIcon as Rewind } from "@phosphor-icons/react/Rewind";
import { SpeakerSimpleHighIcon as SpeakerSimpleHigh } from "@phosphor-icons/react/SpeakerSimpleHigh";
import { SpeakerSimpleXIcon as SpeakerSimpleX } from "@phosphor-icons/react/SpeakerSimpleX";
import { SunIcon as Sun } from "@phosphor-icons/react/Sun";
import type { ChatMessage } from "@veolms/contracts";
import {
  canAdjustElementVolume,
  formatMediaTime,
  toPlayerPoint,
  useLoaderVisible,
  type PlayerController,
} from "@veolms/video-player";
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { flushSync } from "react-dom";

import { ScreenLock } from "../components/video/ScreenLock";
import { cn } from "../lib/utils";
import { useHaptics } from "../native-bridge";
import { ChatAvatar } from "./ChatAvatar";
import { ChatImage } from "./ChatImage";
import { mediaKey, MediaThumb } from "./MediaThumb";
import type { ViewableMedia } from "./MessageAttachments";
import { MessageText } from "./MessageText";
import {
  usePhoneViewerGestures,
  type LevelKind,
} from "./usePhoneViewerGestures";
import type { ViewerFullscreen } from "./useViewerFullscreen";
import { VideoThumb } from "./VideoThumb";

/** The buttons over a playing video go this long after the last touch. */
const HIDE_MS = 3_000;
/** A video swiped to that has not begun by now brings the buttons back. */
const START_WAIT_MS = 1_500;
const LEVEL_GONE_MS = 500;
const DOWNLOAD_TICK_MS = 1_600;
const MIN_BRIGHTNESS = 0.1;
const SEEK_TAP_SECONDS = 10;
const SEEK_KEY_SECONDS = 5;
/** Scrolled this close to the row's start, earlier files are loaded. */
const NEAR_START_PX = 160;
/** The row under its cards' height: its own room (see `--viewer-shelf`). */
const ROW_ROOM_PX = 24;

/**
 * Where things stand, upright and sideways. `edge`: the room at the sides,
 * clear of a notch; `foot`: the phone's own bar below.
 */
const placesOf = (wide: boolean, turned: boolean) => {
  // A quarter turn puts the phone's top at the viewer's left.
  const edge = turned
    ? "max(32px, var(--app-inset-top), var(--app-inset-bottom))"
    : `max(${wide ? 32 : 0}px, var(--app-inset-left), var(--app-inset-right))`;
  const from = (px: number) => `calc(${edge} + ${px}px)`;
  const foot = turned ? "var(--app-inset-left)" : "var(--app-inset-bottom)";
  return {
    "--viewer-edge": from(4),
    "--viewer-lock": from(3),
    "--viewer-side": from(wide ? 4 : 10),
    "--viewer-pad": from(wide ? 4 : 16),
    "--viewer-top": wide ? "8px" : "max(8px, var(--app-inset-top))",
    "--viewer-line": wide ? "34px" : `calc(26px + ${foot})`,
    "--viewer-arrow": wide ? "12px" : `calc(12px + ${foot})`,
    // The side buttons and play make room for the row only where it is tight.
    "--viewer-rise": wide ? "0.65" : "0",
    "--viewer-card": "clamp(76px, 25cqmin, 100px)",
    "--viewer-shelf": `calc(var(--viewer-card) + 24px + ${foot})`,
  } as CSSProperties;
};
/** The way the time, the line and the side buttons go with the row. */
const LIFT =
  "calc(var(--viewer-lift) * (var(--viewer-line) - 3px - var(--viewer-shelf)))";
const RISES: CSSProperties = { translate: `0 ${LIFT}` };
const RISES_LESS: CSSProperties = {
  translate: `0 calc(${LIFT} * var(--viewer-rise))`,
};
const PHOTO_ARROW_RISES: CSSProperties = {
  translate:
    "0 calc(var(--viewer-lift) * (var(--viewer-arrow) - 6px - var(--viewer-shelf)))",
};
/** Just over the time line. */
const OVER_THE_LINE = "calc(var(--viewer-line) + 30px)";
const MOVES =
  "transition-[--viewer-lift] duration-340 ease-[cubic-bezier(0.22,0.8,0.24,1)] group-data-pulling/viewer:transition-none motion-reduce:transition-none";

const FOCUS =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";
const PRESSED =
  "[&_svg]:transition-transform [&_svg]:duration-150 [&_svg]:ease-[cubic-bezier(0.2,0,0,1)] not-disabled:active:[&_svg]:scale-86 motion-reduce:[&_svg]:transition-none";
const GLASS =
  "shadow-[inset_0_1px_3px_rgb(255_255_255/0.22),inset_0_0_12px_rgb(255_255_255/0.05),0_6px_20px_rgb(4_12_24/0.18)]";
const barButton = cn(
  "pointer-events-auto grid size-11 cursor-pointer place-items-center rounded-full border-0 bg-transparent p-0 text-white transition-colors duration-150 hover:bg-white/12 [&_svg]:drop-shadow-[0_1px_2px_rgb(0_0_0/0.5)]",
  FOCUS,
  PRESSED,
);
const roundButton = cn(
  "pointer-events-auto grid cursor-pointer place-items-center rounded-full border-0 bg-[rgb(12_18_28/0.5)] p-0 text-white hover:not-disabled:bg-[rgb(40_48_60/0.75)] disabled:cursor-default disabled:bg-[rgb(12_18_28/0.3)] disabled:[&_svg]:opacity-40",
  GLASS,
  FOCUS,
  PRESSED,
);

const nothing = () => () => undefined;

/** One value of the player's, or `without` while there is no player. */
function usePlayerValue<Value extends string | number | boolean>(
  controller: PlayerController | null,
  read: (snapshot: ReturnType<PlayerController["getSnapshot"]>) => Value,
  without: Value,
): Value {
  return useSyncExternalStore(controller?.subscribe ?? nothing, () =>
    controller ? read(controller.getSnapshot()) : without,
  );
}

const clamp = (value: number, from: number, to: number) =>
  Math.min(to, Math.max(from, value));
const isSilent = (muted: boolean, volume: number) => muted || volume <= 0;

/** Sound and brightness, for the next video, while the viewer is open. */
export interface KeptSettings {
  muted?: boolean;
  volume?: number;
  /** The volume before it was pulled down to nothing. */
  loud?: number;
  brightness?: number;
}

/**
 * The chat's viewer on a phone, the same upright and sideways (approved 1 Jan
 * 2027): the photo or video fills the screen and nothing stands around it.
 * Back and who sent it at the top left, sound, download and the lock at the
 * top right, the file before and after at the sides, play in the middle, the
 * time below; upright the message's words too. The chat's other files wait
 * under the screen and come with a pull up, or the small arrow (see
 * `usePhoneViewerGestures` for every tap and drag). What belongs to the
 * message (reply, forward, star…) is in its own menu in the chat.
 *
 * It lies over the viewer's own photo or player, which stay the same ones
 * when the phone is turned: a video plays on.
 */
export function PhoneViewer({
  items,
  index,
  onIndex,
  onBack,
  onNearStart,
  root,
  picture,
  title,
  when,
  wide,
  controller,
  downloadUrl,
  isPhotoZoomed,
  screen,
  mayFillScreen,
  locked,
  onLockedChange,
  keys,
  keptRef,
}: {
  items: ViewableMedia[];
  index: number;
  onIndex: (index: number) => void;
  onBack: () => void;
  onNearStart?: () => void;
  /** The viewer: it takes the touches. */
  root: RefObject<HTMLElement | null>;
  /** The photo or the player: it follows a swipe. */
  picture: RefObject<HTMLElement | null>;
  /** Who sent it (its name, when that is not known), and when. */
  title: string;
  when: string | null;
  /** Held sideways, or turned so. */
  wide: boolean;
  /** The open video's player; null for a photo, and until it is there. */
  controller: PlayerController | null;
  downloadUrl: string;
  isPhotoZoomed: () => boolean;
  screen: ViewerFullscreen;
  /** A browser hides its bars with the first touch; the app has none. */
  mayFillScreen: boolean;
  locked: boolean;
  onLockedChange: (locked: boolean) => void;
  /** The viewer's keys go here first; true: taken. */
  keys: RefObject<((event: KeyboardEvent) => boolean) | null>;
  /** Held by the viewer: a document in between ends this part of it. */
  keptRef: RefObject<KeptSettings>;
}) {
  const item = items[index]!;
  const isVideo = item.kind === "video";
  const haptic = useHaptics();
  const layerRef = useRef<HTMLDivElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const arrowRef = useRef<HTMLButtonElement>(null);
  const levelRef = useRef<((level: Level | null) => void) | null>(null);
  const shadeRef = useRef<((brightness: number) => void) | null>(null);

  const [visible, setVisible] = useState(true);
  const [rowOpen, setRowOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [scrubbing, setScrubbing] = useState(false);
  const [closing, setClosing] = useState(false);
  const [touches, setTouches] = useState(0);
  /** The file under the finger while one is held and slid. */
  const [sliding, setSliding] = useState<string | null>(null);

  const playing = usePlayerValue(
    controller,
    ({ media }) => !media.paused && !media.ended,
    false,
  );
  /** Held for 2x: only the picture and "2× speed", as in a lesson. */
  const boosted = usePlayerValue(
    controller,
    ({ ui }) => ui.temporarySpeedBoost,
    false,
  );

  // ---- what hides, and when
  const touched = useCallback(() => setTouches((count) => count + 1), []);
  useEffect(() => {
    if (!visible || !playing || rowOpen || dragging || scrubbing || locked)
      return undefined;
    const timer = setTimeout(() => {
      // Not from under the keyboard.
      if (!layerRef.current?.querySelector(":focus-visible")) setVisible(false);
    }, HIDE_MS);
    return () => clearTimeout(timer);
  }, [visible, playing, rowOpen, dragging, scrubbing, locked, touches, index]);
  // Paused, or at its end: the buttons are there, and stay. A video swiped
  // to without them has a moment to begin.
  const played = useRef<PlayerController | null>(null);
  useEffect(() => {
    if (!isVideo) return undefined;
    if (playing) {
      played.current = controller;
      return undefined;
    }
    if (controller && played.current === controller) {
      setVisible(true);
      return undefined;
    }
    const timer = setTimeout(() => setVisible(true), START_WAIT_MS);
    return () => clearTimeout(timer);
  }, [controller, isVideo, playing]);

  // ---- the row of files
  /** Moves everything that goes with the row; 1 is open. */
  const place = useCallback((lift: number) => {
    for (const part of layerRef.current?.querySelectorAll<HTMLElement>(
      "[data-lift]",
    ) ?? [])
      part.style.setProperty("--viewer-lift", String(lift));
  }, []);
  // After every render: another file brings other parts.
  useLayoutEffect(() => {
    if (!dragging) place(rowOpen ? 1 : 0);
  });
  const centre = useCallback(() => {
    const row = rowRef.current;
    const open = row?.querySelector<HTMLElement>("[aria-current=true]");
    if (row && open)
      row.scrollLeft =
        open.offsetLeft - (row.clientWidth - open.offsetWidth) / 2;
  }, []);
  const openRow = useCallback(
    (open: boolean) => {
      if (open) {
        centre();
        setVisible(true);
      } else if (rowRef.current?.contains(document.activeElement)) {
        // The keyboard goes back to the arrow, not off the screen.
        arrowRef.current?.focus({ preventScroll: true });
      }
      setRowOpen(open);
      place(open ? 1 : 0);
      touched();
    },
    [centre, place, touched],
  );

  // ---- full screen
  /** Left with the button: the next touch does not bring it back. */
  const [barsWanted, setBarsWanted] = useState(false);
  useEffect(() => {
    if (!wide) setBarsWanted(false);
  }, [wide]);
  const hideBars = () => {
    if (mayFillScreen && !barsWanted && !screen.fullscreen && !screen.turned)
      void screen.enter("tap");
  };
  // Upright the browser's bars go and come with a photo's buttons.
  const { enteredBy, leave: leaveFullscreen } = screen;
  const barsStayAway = wide || locked || dragging || (!isVideo && !visible);
  useEffect(() => {
    if (enteredBy === "tap" && !barsStayAway) leaveFullscreen();
  }, [barsStayAway, enteredBy, leaveFullscreen]);
  // The phone brought them back by itself: a photo's buttons too.
  const wasFull = useRef(false);
  useEffect(() => {
    if (wasFull.current && !screen.fullscreen && !isVideo) setVisible(true);
    wasFull.current = screen.fullscreen;
  }, [isVideo, screen.fullscreen]);

  const goTo = (to: number) => {
    openRow(false);
    setVisible(true);
    if (to !== index) {
      onIndex(to);
      return;
    }
    // The open file again: from its start.
    controller?.seekTo(0);
    void controller?.play().catch(() => undefined);
  };

  // ---- sound, kept from one file to the next
  useEffect(() => {
    if (!controller) return;
    const { muted, volume } = keptRef.current;
    // The phone's own volume stays by itself.
    if (volume !== undefined && !controller.usesSystemVolume())
      controller.setVolume(volume);
    if (muted !== undefined) controller.setMuted(muted);
  }, [controller, keptRef]);

  const toggleSound = () => {
    if (!controller) return;
    const { media } = controller.getSnapshot();
    const volume = controller.getUserVolume();
    if (!isSilent(media.muted, volume)) {
      keptRef.current.muted = true;
      controller.setMuted(true);
      return;
    }
    // Drawn down to nothing: sound means the loudness it had before.
    if (volume <= 0) {
      const loud = keptRef.current.loud ?? 1;
      keptRef.current.volume = loud;
      controller.setUserVolume(loud);
    }
    keptRef.current.muted = false;
    controller.setMuted(false);
  };

  // ---- holding a file and sliding along the row
  const slideFrom = useRef<{ key: string; playing: boolean } | null>(null);
  const slidingTo = useRef<string | null>(null);

  const changesVolume =
    controller !== null &&
    (controller.usesSystemVolume() || canAdjustElementVolume());

  usePhoneViewerGestures(root, {
    file: mediaKey(item),
    rowOpen,
    isTurned: screen.turned,
    doubleTap: !isVideo ? "zoom" : controller ? "seek" : null,
    picture,
    canGo: (direction) => items[index + direction] !== undefined,
    onGo: (direction) => onIndex(index + direction),
    onClosing: setClosing,
    onClose: onBack,
    levelAt: (side) =>
      side === "left"
        ? "brightness"
        : changesVolume
          ? "volume"
          : isVideo
            ? "fixed"
            : null,
    isZoomed: () =>
      isPhotoZoomed() || (controller?.getSnapshot().ui.zoom.scale ?? 1) > 1,
    isPlayerHeld: () => {
      const ui = controller?.getSnapshot().ui;
      return Boolean(ui && (ui.temporarySpeedBoost || ui.scrubbing));
    },
    rowTravel: () =>
      clamp(
        Math.min(
          root.current?.offsetHeight ?? 0,
          root.current?.offsetWidth ?? 0,
        ) * 0.25,
        76,
        100,
      ) + ROW_ROOM_PX,
    onTap: () => {
      if (wide || (!isVideo && !rowOpen && visible)) hideBars();
      if (rowOpen) openRow(false);
      else {
        setVisible((shown) => !shown);
        touched();
      }
    },
    onSeekTap: (direction) => {
      controller?.seekBy(direction * SEEK_TAP_SECONDS);
      const mark = layerRef.current?.querySelector(
        `[data-seek="${direction}"]`,
      );
      mark?.animate(
        [
          { opacity: 0, scale: 0.9 },
          { opacity: 1, scale: 1, offset: 0.25 },
          { opacity: 1, scale: 1, offset: 0.6 },
          { opacity: 0, scale: 1 },
        ],
        { duration: 650, easing: "ease-out" },
      );
    },
    onDragChange: (now) => {
      setDragging(now);
      touched();
    },
    onPull: (lift) => {
      const layer = layerRef.current;
      if (layer && !layer.hasAttribute("data-pulling")) {
        if (!rowOpen) centre();
        layer.setAttribute("data-pulling", "");
        setVisible(true);
      }
      place(lift);
    },
    onPullEnd: (open) => {
      layerRef.current?.removeAttribute("data-pulling");
      setRowOpen(open);
      place(open ? 1 : 0);
    },
    readLevel: (kind) => {
      if (kind === "brightness") return keptRef.current.brightness ?? 1;
      if (!controller) return 1;
      // What the sound button brings back after a pull down to nothing.
      if (controller.getUserVolume() > 0)
        keptRef.current.loud = controller.getUserVolume();
      // Muted, it is pulled up from silence.
      return controller.getSnapshot().media.muted
        ? 0
        : controller.getUserVolume();
    },
    onLevel: (kind, value) => {
      const level =
        Math.round(
          clamp(value, kind === "brightness" ? MIN_BRIGHTNESS : 0, 1) * 100,
        ) / 100;
      if (kind === "brightness") {
        keptRef.current.brightness = level;
        shadeRef.current?.(level);
      } else {
        keptRef.current.volume = level;
        if (level > 0) keptRef.current.muted = false;
        controller?.setUserVolume(level);
      }
      levelRef.current?.({ kind, value: level });
    },
    onLevelEnd: () => levelRef.current?.(null),
    onSlideStart: () => {
      const key = mediaKey(item);
      slideFrom.current = { key, playing };
      slidingTo.current = key;
      controller?.pause();
      setSliding(key);
      haptic("drag-start", 8);
    },
    onSlideTo: (key) => {
      if (slidingTo.current === key) return;
      slidingTo.current = key;
      setSliding(key);
    },
    onSlideEnd: (undone) => {
      const from = slideFrom.current;
      const to = slidingTo.current;
      slideFrom.current = null;
      slidingTo.current = null;
      setSliding(null);
      setVisible(true);
      const at = items.findIndex((media) => mediaKey(media) === to);
      if (!undone && to !== from?.key && at >= 0) onIndex(at);
      else if (from?.playing) void controller?.play().catch(() => undefined);
    },
  });

  const lock = (on: boolean) => {
    if (on) openRow(false);
    screen.holdTurning(on);
    setVisible(true);
    touched();
    onLockedChange(on);
  };

  // ---- keys: the player has the rest (Space, K, J, L, left, right, F)
  useImperativeHandle(keys, () => (event: KeyboardEvent) => {
    if (locked) return true;
    if (event.ctrlKey || event.metaKey || event.altKey) return false;
    if (event.key === "ArrowUp" && !rowOpen) {
      flushSync(() => openRow(true));
      rowRef.current
        ?.querySelector<HTMLElement>("[aria-current=true]")
        ?.focus({ preventScroll: true });
    } else if (
      rowOpen &&
      (event.key === "ArrowDown" || event.key === "Escape")
    ) {
      openRow(false);
    } else if (isVideo && event.key.toLowerCase() === "m") {
      toggleSound();
    } else return false;
    event.preventDefault();
    return true;
  });

  const buttonsShown =
    visible && !locked && !closing && sliding === null && !boosted;
  const words = item.message?.body.trim() ? item.message : null;
  const shownKey = sliding ?? mediaKey(item);

  return (
    <div
      ref={layerRef}
      data-phone-viewer=""
      data-sliding={sliding === null ? undefined : ""}
      className="group/viewer pointer-events-none absolute inset-0 z-20 touch-none overflow-hidden text-white select-none [-webkit-touch-callout:none] [container-type:size]"
      style={placesOf(wide, screen.turned)}
      onClickCapture={(event) => {
        const target = event.target as Element;
        if (wide && !target.closest("[data-leaves]")) hideBars();
        touched();
      }}
    >
      {sliding !== null && sliding !== mediaKey(item) ? (
        <Still item={items.find((media) => mediaKey(media) === sliding)} />
      ) : null}
      <Shade set={shadeRef} keptRef={keptRef} />
      <div
        data-lift=""
        className={cn(
          "absolute inset-0",
          wide
            ? "bg-[linear-gradient(#05070b4d,#05070b59_40%,#05070bd9_72%,#05070bf5)]"
            : "bg-[linear-gradient(#05070b4d,#05070b40_60%,#05070bd9_82%,#05070bf5)]",
          MOVES,
        )}
        style={{
          opacity: sliding === null ? "min(var(--viewer-lift), 1)" : 0.5,
        }}
      />

      <div
        inert={!buttonsShown}
        className={cn(
          "absolute inset-0 transition-[opacity,visibility] duration-200 ease-in-out motion-reduce:transition-none",
          !buttonsShown && "invisible opacity-0",
        )}
        // Shown for as long as they are looked for with the keyboard.
        onFocus={touched}
        onBlur={touched}
      >
        <button
          type="button"
          data-lift=""
          ref={arrowRef}
          aria-label={rowOpen ? "Hide the files" : "Show all files"}
          aria-expanded={rowOpen}
          onClick={() => openRow(!rowOpen)}
          className={cn(
            "pointer-events-auto absolute left-1/2 z-10 -ml-8 flex h-11 w-16 cursor-pointer items-end justify-center border-0 bg-transparent p-0 text-white hover:opacity-100",
            isVideo
              ? "opacity-70 [&_svg]:drop-shadow-[0_1px_1px_rgb(0_0_0/0.6)]"
              : "opacity-90 [&_svg]:[filter:drop-shadow(0_0_1px_rgb(0_0_0/0.9))_drop-shadow(0_0_4px_rgb(0_0_0/0.8))]",
            FOCUS,
            MOVES,
          )}
          style={
            isVideo
              ? { ...RISES, bottom: "calc(var(--viewer-line) + 28px)" }
              : { ...PHOTO_ARROW_RISES, bottom: "var(--viewer-arrow)" }
          }
        >
          <span
            data-lift=""
            className={cn("-mb-0.75 block", MOVES)}
            style={{ rotate: "calc(min(var(--viewer-lift), 1) * 180deg)" }}
          >
            <CaretUp size={16} className="block" />
          </span>
        </button>
        <div
          className={cn(
            "absolute inset-x-0 top-0",
            wide
              ? "h-[min(96px,24%)] bg-[linear-gradient(#05070bd9,#05070b8c_50%,transparent)]"
              : "h-[calc(104px+var(--viewer-top))] bg-[linear-gradient(#05070bb3,#05070b73_50%,transparent)]",
          )}
        />
        {isVideo || (words && !wide) ? (
          <div
            className={cn(
              "absolute inset-x-0 bottom-0",
              wide
                ? "h-30 bg-[linear-gradient(transparent,#05070b40_42%,#05070ba6)]"
                : "h-47.5 bg-[linear-gradient(transparent,#05070b66_40%,#05070bcc)]",
            )}
          />
        ) : null}

        <div
          className="absolute top-(--viewer-top) flex"
          style={{ left: "var(--viewer-edge)" }}
        >
          <button
            type="button"
            data-leaves=""
            aria-label="Back to the chat"
            onClick={onBack}
            className={barButton}
          >
            <ArrowLeft size={24} />
          </button>
        </div>
        <div
          className="absolute top-(--viewer-top) flex h-11 items-center gap-2.5 [text-shadow:0_1px_2px_rgb(0_0_0/0.5)]"
          style={{
            left: `calc(var(--viewer-edge) + ${wide ? 48 : 46}px)`,
            right: `calc(var(--viewer-edge) + ${wide ? 152 : 134}px)`,
          }}
        >
          {item.senderName ? (
            <ChatAvatar
              name={item.senderAvatarName ?? item.senderName}
              url={item.senderAvatarUrl}
              size="sm"
              className="size-8.5 text-[13px] font-bold text-white [text-shadow:none]"
            />
          ) : null}
          <span className="flex min-w-0 flex-col leading-[1.35]">
            <span className="truncate text-[15px] font-semibold">{title}</span>
            <span className="flex text-xs leading-[1.35] whitespace-pre text-white/75">
              {when ? <span className="min-w-0 truncate">{when}</span> : null}
              {items.length > 1 ? (
                <span className="shrink-0">
                  {`${when ? " · " : ""}${index + 1} of ${items.length}`}
                </span>
              ) : null}
            </span>
          </span>
        </div>
        <div
          className={cn("absolute top-(--viewer-top) flex", wide && "gap-1")}
          style={{ right: "var(--viewer-edge)" }}
        >
          {controller ? (
            <SoundButton controller={controller} onPress={toggleSound} />
          ) : null}
          <DownloadButton
            key={downloadUrl}
            url={downloadUrl}
            name={item.name}
          />
          {/* The lock's place: it stands by itself, as it stays when these
              buttons go. */}
          <span className="w-11" />
        </div>

        <SideButton
          side="left"
          label="Previous in this chat"
          disabled={index === 0}
          onPress={() => goTo(index - 1)}
        >
          <CaretLeft size={22} />
        </SideButton>
        <SideButton
          side="right"
          label="Next in this chat"
          disabled={index === items.length - 1}
          onPress={() => goTo(index + 1)}
        >
          <CaretRight size={22} />
        </SideButton>

        {controller ? (
          <>
            <PlayButton controller={controller} playing={playing} />
            <div
              data-lift=""
              className={cn(
                "absolute flex h-11 items-center text-xs tabular-nums",
                MOVES,
              )}
              style={{
                ...RISES,
                left: "var(--viewer-pad)",
                bottom: OVER_THE_LINE,
              }}
            >
              <span
                className={cn(
                  "flex h-8 items-center rounded-full bg-[rgb(12_18_28/0.16)] px-3.5",
                  GLASS,
                )}
              >
                <Time controller={controller} />
              </span>
            </div>
            {!wide || enteredBy === "button" ? (
              <div
                data-lift=""
                className={cn("absolute", MOVES)}
                style={{
                  ...RISES,
                  right: "var(--viewer-side)",
                  bottom: OVER_THE_LINE,
                }}
              >
                <button
                  type="button"
                  data-leaves=""
                  aria-label={
                    wide ? "Leave full screen" : "Turn the picture sideways"
                  }
                  onClick={() => {
                    if (!wide) return void screen.enter("button");
                    setBarsWanted(true);
                    leaveFullscreen();
                  }}
                  className={cn(barButton, "rounded-xl hover:bg-transparent")}
                >
                  <span
                    className={cn(
                      "grid size-8 place-items-center rounded-full bg-[rgb(12_18_28/0.16)]",
                      GLASS,
                    )}
                  >
                    {wide ? (
                      <ArrowsInSimple size={20} />
                    ) : (
                      <ArrowsOutSimple size={20} />
                    )}
                  </span>
                </button>
              </div>
            ) : null}
            <div
              data-lift=""
              className={cn("absolute h-7", MOVES)}
              style={{
                ...RISES,
                left: "var(--viewer-pad)",
                right: "var(--viewer-pad)",
                bottom: "var(--viewer-line)",
              }}
            >
              <TimeLine
                controller={controller}
                root={root}
                onScrubbing={setScrubbing}
              />
            </div>
          </>
        ) : null}

        {words && !wide ? (
          <Words
            key={words.id}
            message={words}
            video={isVideo}
            away={rowOpen}
          />
        ) : null}
      </div>

      {isVideo ? (
        <>
          <SeekMark direction={-1} />
          <SeekMark direction={1} />
        </>
      ) : null}

      <FileRow
        items={items}
        shownKey={shownKey}
        openKey={mediaKey(item)}
        controller={sliding === null ? controller : null}
        open={rowOpen}
        rowRef={rowRef}
        turned={screen.turned}
        onPick={goTo}
        onNearStart={onNearStart}
      />
      <LevelPill set={levelRef} />

      <ScreenLock
        locked={locked}
        onLockedChange={lock}
        visible={buttonsShown}
        fullscreen={screen.fullscreen || enteredBy === "button"}
        className="absolute! top-[calc(var(--viewer-top)-1px)] right-(--viewer-lock) z-30"
      />
    </div>
  );
}

/** The picture made darker: the page does it, the phone's screen stays. */
function Shade({
  set,
  keptRef,
}: {
  set: RefObject<((brightness: number) => void) | null>;
  keptRef: RefObject<KeptSettings>;
}) {
  const [brightness, setBrightness] = useState(
    () => keptRef.current.brightness ?? 1,
  );
  useImperativeHandle(set, () => setBrightness, []);
  if (brightness >= 1) return null;
  return (
    <div
      data-viewer-shade=""
      className="absolute inset-0 bg-black"
      style={{ opacity: 1 - brightness }}
    />
  );
}

/** The message's words, over the foot of an upright picture. */
function Words({
  message,
  video,
  away,
}: {
  message: ChatMessage;
  video: boolean;
  /** The row of files is in their place. */
  away: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [long, setLong] = useState(false);
  useLayoutEffect(() => {
    const words = box.current!;
    setLong(words.scrollHeight > words.clientHeight + 2);
  }, [message.body]);
  return (
    <div
      ref={box}
      data-lift=""
      data-viewer-long-words={long ? "" : undefined}
      inert={away}
      className={cn(
        "absolute max-h-21 overflow-hidden text-center text-[14.5px]/[21px] text-balance [overflow-wrap:anywhere] whitespace-pre-wrap text-white/94 [text-shadow:0_1px_2px_rgb(0_0_0/0.6)] [&_a]:pointer-events-auto [&_pre]:pointer-events-auto",
        long &&
          "pointer-events-auto touch-pan-y [scrollbar-width:none] overflow-y-auto [mask-image:linear-gradient(#000_calc(100%-18px),transparent)]",
        MOVES,
      )}
      style={{
        left: "var(--viewer-pad)",
        right: "var(--viewer-pad)",
        bottom: video
          ? "calc(var(--viewer-line) + 80px)"
          : "calc(var(--viewer-arrow) + 46px)",
        opacity: "calc(1 - var(--viewer-lift) * 3)",
      }}
    >
      <MessageText
        text={message.body}
        mentions={{
          people: message.mentioned ?? [],
          everyone: message.mentionAll ?? false,
        }}
      />
    </div>
  );
}

/** The file under the finger, still, over the one that waits. */
function Still({ item }: { item: ViewableMedia | undefined }) {
  const root = useRef<HTMLDivElement>(null);
  if (!item) return null;
  return (
    <div
      ref={root}
      data-viewer-still=""
      className="absolute inset-0 grid place-items-center bg-black"
    >
      {item.kind === "image" ? (
        <ChatImage
          key={mediaKey(item)}
          src={item.url}
          alt=""
          draggable={false}
          className="absolute inset-0 size-full object-contain"
        />
      ) : item.kind === "video" ? (
        <VideoThumb
          key={mediaKey(item)}
          src={item.url}
          className="absolute inset-0 size-full object-contain"
        />
      ) : (
        <span className="size-30 overflow-hidden rounded-xl">
          <MediaThumb media={item} root={root} />
        </span>
      )}
    </div>
  );
}

function SideButton({
  side,
  label,
  disabled,
  onPress,
  children,
}: {
  side: "left" | "right";
  label: string;
  disabled: boolean;
  onPress: () => void;
  children: ReactNode;
}) {
  return (
    <div
      data-lift=""
      className={cn("absolute top-[calc(50%-23px)]", MOVES)}
      style={{ ...RISES_LESS, [side]: "var(--viewer-side)" }}
    >
      <button
        type="button"
        aria-label={label}
        disabled={disabled}
        onClick={onPress}
        className={cn(roundButton, "size-11.5")}
      >
        {children}
      </button>
    </div>
  );
}

function PlayButton({
  controller,
  playing,
}: {
  controller: PlayerController;
  playing: boolean;
}) {
  // The loader, or what went wrong, stands in the same place.
  const loading = useLoaderVisible(controller);
  const failed = usePlayerValue(
    controller,
    ({ media }) => media.error !== null,
    false,
  );
  return (
    <div
      data-lift=""
      className={cn("absolute inset-0 grid place-items-center", MOVES)}
      style={RISES_LESS}
    >
      {loading || failed ? null : (
        <button
          type="button"
          aria-label={playing ? "Pause" : "Play"}
          onClick={() => {
            const { media } = controller.getSnapshot();
            if (playing) return controller.pause();
            if (media.ended) controller.seekTo(0);
            void controller.play().catch(() => undefined);
          }}
          className={cn(roundButton, "size-15.5")}
        >
          {playing ? (
            <Pause size={29} weight="fill" />
          ) : (
            <Play size={29} weight="fill" />
          )}
        </button>
      )}
    </div>
  );
}

function SoundButton({
  controller,
  onPress,
}: {
  controller: PlayerController;
  onPress: () => void;
}) {
  const silent = usePlayerValue(
    controller,
    ({ media, ui }) => isSilent(media.muted, ui.systemVolume ?? media.volume),
    false,
  );
  return (
    <button
      type="button"
      aria-label={silent ? "Turn sound on" : "Mute"}
      onClick={onPress}
      className={barButton}
    >
      {silent ? <SpeakerSimpleX size={22} /> : <SpeakerSimpleHigh size={22} />}
    </button>
  );
}

/** The real file, as sent. The tick says the press was heard. */
function DownloadButton({ url, name }: { url: string; name: string }) {
  const [started, setStarted] = useState(0);
  useEffect(() => {
    if (started === 0) return undefined;
    const timer = setTimeout(() => setStarted(0), DOWNLOAD_TICK_MS);
    return () => clearTimeout(timer);
  }, [started]);
  return (
    <a
      href={url}
      download={name}
      aria-label={started ? "Download started" : "Download"}
      onClick={() => setStarted((count) => count + 1)}
      className={barButton}
    >
      {started ? <Check size={23} /> : <DownloadSimple size={23} />}
    </a>
  );
}

/** The moment shown: the finger's on the line, else the video's. */
const useShownTime = (controller: PlayerController | null) =>
  usePlayerValue(
    controller,
    ({ media, ui }) =>
      ui.scrubbing && ui.previewTime !== null
        ? ui.previewTime
        : media.currentTime,
    0,
  );
const useDuration = (controller: PlayerController | null) =>
  usePlayerValue(
    controller,
    ({ media }) =>
      Number.isFinite(media.duration) && media.duration > 0
        ? media.duration
        : 0,
    0,
  );
const share = (time: number, duration: number) =>
  `${duration > 0 ? clamp(time / duration, 0, 1) * 100 : 0}%`;

function Time({ controller }: { controller: PlayerController }) {
  const time = useShownTime(controller);
  const duration = useDuration(controller);
  return `${formatMediaTime(time)} / ${formatMediaTime(duration)}`;
}

function TimeLine({
  controller,
  root,
  onScrubbing,
}: {
  controller: PlayerController;
  root: RefObject<HTMLElement | null>;
  onScrubbing: (scrubbing: boolean) => void;
}) {
  const time = useShownTime(controller);
  const duration = useDuration(controller);
  const lineRef = useRef<HTMLDivElement>(null);
  const finger = useRef<number | null>(null);
  // Turned upright, or another file, with the finger still on the line.
  useEffect(
    () => () => {
      if (finger.current === null) return;
      finger.current = null;
      controller.setScrubbing(false);
      controller.setPreviewTime(null);
      onScrubbing(false);
    },
    [controller, onScrubbing],
  );

  const timeAt = (event: ReactPointerEvent) => {
    const line = lineRef.current!;
    const area = root.current;
    const bounds = line.getBoundingClientRect();
    // Along the line, whichever way the viewer is turned.
    const start = toPlayerPoint(bounds.right, bounds.top, area).x;
    const from = Math.min(
      start,
      toPlayerPoint(bounds.left, bounds.top, area).x,
    );
    const x = toPlayerPoint(event.clientX, event.clientY, area).x;
    return clamp((x - from) / line.offsetWidth, 0, 1) * duration;
  };
  const end = (event: ReactPointerEvent, cancelled: boolean) => {
    if (finger.current !== event.pointerId) return;
    finger.current = null;
    if (!cancelled) controller.seekTo(timeAt(event));
    controller.setScrubbing(false);
    controller.setPreviewTime(null);
    onScrubbing(false);
  };

  return (
    <div
      ref={lineRef}
      role="slider"
      tabIndex={0}
      aria-label="Video timeline"
      aria-valuemin={0}
      aria-valuemax={Math.round(duration)}
      aria-valuenow={Math.round(time)}
      aria-valuetext={`${formatMediaTime(time)} of ${formatMediaTime(duration)}`}
      className="pointer-events-auto relative h-7 cursor-pointer touch-none rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
      onPointerDown={(event) => {
        if (duration <= 0 || finger.current !== null) return;
        finger.current = event.pointerId;
        event.currentTarget.setPointerCapture(event.pointerId);
        onScrubbing(true);
        controller.setScrubbing(true);
        const at = timeAt(event);
        controller.setPreviewTime(at);
        controller.scrubTo(at);
      }}
      onPointerMove={(event) => {
        if (finger.current !== event.pointerId) return;
        const at = timeAt(event);
        controller.setPreviewTime(at);
        controller.scrubTo(at);
      }}
      onPointerUp={(event) => end(event, false)}
      onPointerCancel={(event) => end(event, true)}
      onKeyDown={(event: ReactKeyboardEvent) => {
        const step =
          event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
        if (step === 0) return;
        event.preventDefault();
        controller.seekBy(step * SEEK_KEY_SECONDS);
      }}
    >
      <span className="absolute inset-x-0 top-3.25 h-0.5 rounded-xs bg-white/32" />
      <span
        className="absolute top-3.25 left-0 h-0.5 rounded-xs bg-white"
        style={{ width: share(time, duration) }}
      />
      <span
        className="absolute top-1.25 -ml-0.5 h-4.5 w-1 rounded-xs bg-white shadow-[0_0_0_1px_rgb(0_0_0/0.12)]"
        style={{ left: share(time, duration) }}
      />
    </div>
  );
}

function SeekMark({ direction }: { direction: -1 | 1 }) {
  const Icon = direction < 0 ? Rewind : FastForward;
  return (
    <div
      data-seek={direction}
      aria-hidden="true"
      className={cn(
        "absolute top-1/2 w-23 -translate-y-1/2 text-center text-sm font-semibold opacity-0",
        direction < 0 ? "left-[12%]" : "right-[12%]",
      )}
    >
      <Icon size={26} weight="fill" className="mx-auto mb-1.5 block" />
      10 seconds
    </div>
  );
}

interface Level {
  kind: LevelKind;
  value: number;
}

/** The brightness or the volume while a finger changes it. */
function LevelPill({
  set,
}: {
  set: RefObject<((level: Level | null) => void) | null>;
}) {
  const [level, setLevel] = useState<Level | null>(null);
  const [shown, setShown] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  useImperativeHandle(
    set,
    () => (next: Level | null) => {
      clearTimeout(timer.current);
      if (next) {
        setLevel(next);
        setShown(true);
      } else {
        timer.current = setTimeout(() => setShown(false), LEVEL_GONE_MS);
      }
    },
    [],
  );
  if (!level) return null;
  const Icon =
    level.kind === "brightness"
      ? Sun
      : level.value > 0
        ? SpeakerSimpleHigh
        : SpeakerSimpleX;
  const percent = `${Math.round(level.value * 100)}%`;
  return (
    <div
      role="status"
      className={cn(
        "absolute inset-x-0 top-[14%] flex justify-center transition-[opacity,visibility] duration-200 ease-in-out motion-reduce:transition-none",
        !shown && "invisible opacity-0",
      )}
    >
      <span className="flex h-9 items-center gap-2.5 rounded-full bg-[rgb(12_18_28/0.85)] px-3.5 text-sm font-semibold tabular-nums">
        <span className="sr-only">
          {level.kind === "brightness" ? "Brightness" : "Volume"}
        </span>
        <Icon size={18} aria-hidden="true" />
        <span className="h-1.5 w-18 overflow-hidden rounded-full bg-white/25">
          <span className="block h-full bg-white" style={{ width: percent }} />
        </span>
        {percent}
      </span>
    </div>
  );
}

/** A card's width for its height: the file's shape, never a sliver. */
function shapeOf(media: ViewableMedia): number {
  if (media.kind === "file") return 3 / 4;
  return media.width && media.height
    ? clamp(media.width / media.height, 9 / 16, 16 / 9)
    : 16 / 9;
}

/** Every file of the chat, waiting under the screen's foot. */
function FileRow({
  items,
  shownKey,
  openKey,
  controller,
  open,
  rowRef,
  turned,
  onPick,
  onNearStart,
}: {
  items: ViewableMedia[];
  /** The file on screen: the open one, or the one under a sliding finger. */
  shownKey: string;
  openKey: string;
  controller: PlayerController | null;
  open: boolean;
  rowRef: RefObject<HTMLDivElement | null>;
  turned: boolean;
  onPick: (index: number) => void;
  onNearStart?: () => void;
}) {
  // Earlier files added in front keep what is seen where it was.
  const anchor = useRef<{ key?: string; left: number }>({ left: 0 });
  useLayoutEffect(() => {
    const row = rowRef.current;
    const card = row?.querySelector<HTMLElement>("[aria-current=true]");
    if (!row || !card) return;
    const before = anchor.current;
    if (before.key === shownKey && card.offsetLeft !== before.left)
      row.scrollLeft += card.offsetLeft - before.left;
    anchor.current = { key: shownKey, left: card.offsetLeft };
  }, [items, rowRef, shownKey]);

  return (
    <div
      role="group"
      aria-label="All files in this chat"
      inert={!open}
      data-lift=""
      className={cn(
        "absolute inset-x-0 bottom-0 h-(--viewer-shelf) before:pointer-events-none before:absolute before:inset-x-0 before:-top-9 before:bottom-0 before:-z-10 before:bg-[linear-gradient(transparent,#05070bd9_44px,#05070bf5)] before:opacity-0 before:transition-opacity before:duration-250 group-data-sliding/viewer:before:opacity-100",
        MOVES,
      )}
      style={{
        translate: "0 calc((1 - var(--viewer-lift)) * 102%)",
        opacity: "min(1, var(--viewer-lift) * 2.2)",
      }}
    >
      <div
        ref={rowRef}
        data-viewer-row=""
        className={cn(
          "pointer-events-auto relative flex h-full [scrollbar-width:none] items-start gap-2 overflow-x-auto overscroll-x-contain pt-1 group-data-sliding/viewer:-mt-6 group-data-sliding/viewer:h-[calc(100%+24px)] group-data-sliding/viewer:pt-7 [&::-webkit-scrollbar]:hidden",
          turned ? "touch-none" : "touch-pan-x",
        )}
        style={{ paddingInline: "calc(var(--viewer-pad) + 4px)" }}
        onContextMenu={(event) => event.preventDefault()}
        onWheel={(event) => {
          if (Math.abs(event.deltaY) > Math.abs(event.deltaX))
            event.currentTarget.scrollLeft += event.deltaY;
        }}
        onScroll={(event) => {
          if (event.currentTarget.scrollLeft <= NEAR_START_PX) onNearStart?.();
        }}
      >
        {items.map((media, at) => {
          const key = mediaKey(media);
          const length = media.attachment.durationMs;
          const timed = media.kind === "video" && Boolean(length);
          return (
            <button
              key={key}
              type="button"
              data-file={key}
              aria-current={key === shownKey}
              aria-label={`${media.kind === "video" ? "Video" : media.kind === "file" ? "Document" : "Photo"} ${media.name}, ${at + 1} of ${items.length}`}
              onClick={() => onPick(at)}
              className="relative h-(--viewer-card) shrink-0 cursor-pointer overflow-hidden rounded-[9px] border-0 bg-[#1a1e26] p-0 outline-offset-2 outline-white transition-transform duration-200 ease-[cubic-bezier(0.3,0.7,0.2,1)] group-data-sliding/viewer:aria-[current=true]:-translate-y-0.75 after:absolute after:inset-0 after:rounded-[inherit] after:shadow-[inset_0_0_0_1px_rgb(255_255_255/0.12)] after:transition-colors after:duration-150 hover:after:bg-white/10 focus-visible:outline-2 active:scale-97 group-data-sliding/viewer:active:scale-100 group-data-sliding/viewer:after:bg-[rgb(5_7_11/0.22)] group-data-sliding/viewer:after:duration-250 aria-[current=true]:outline-2 aria-[current=true]:outline-solid group-data-sliding/viewer:aria-[current=true]:after:bg-transparent motion-reduce:transition-none"
              style={{ aspectRatio: String(shapeOf(media)) }}
            >
              <MediaThumb media={media} root={rowRef} playMark={!timed} />
              {timed ? (
                <span className="absolute right-1.25 bottom-1.5 rounded-[5px] bg-[rgb(5_7_11/0.78)] px-1.5 text-[11.5px]/[18px] font-semibold tabular-nums">
                  {formatMediaTime(length! / 1000)}
                </span>
              ) : null}
              {key === openKey && controller ? (
                <CardProgress controller={controller} />
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function CardProgress({ controller }: { controller: PlayerController }) {
  const time = useShownTime(controller);
  const duration = useDuration(controller);
  return (
    <span
      className="absolute bottom-0 left-0 h-0.75 bg-white"
      style={{ width: share(time, duration) }}
    />
  );
}
