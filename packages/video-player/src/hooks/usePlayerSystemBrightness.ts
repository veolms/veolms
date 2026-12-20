import { useEffect, useRef, useSyncExternalStore } from "react";
import type { PlayerController } from "../react/PlayerController";
import { MAX_PLAYER_BRIGHTNESS } from "../react/playerState";

/**
 * The screen's brightness, given to the player by a page that runs inside a
 * native app (for example through a WebView bridge). Levels are 0 to 1; the
 * app may limit them (the Android app keeps 0.1 to 1, and changes the screen
 * only while a video is fullscreen). Both calls resolve with the brightness
 * the screen shows now; `null` means the app gave no answer.
 */
export interface PlayerSystemBrightness {
  /** Reads the brightness the screen shows now. */
  get(): Promise<number | null>;
  /** Sets the screen's brightness; resolves with the brightness shown now. */
  set(brightness: number): Promise<number | null>;
}

/** What `SystemBrightnessSync` needs of the player (a `PlayerController`). */
export type SystemBrightnessSyncPlayer = Pick<
  PlayerController,
  "getSnapshot" | "setSystemBrightnessHandler" | "setSystemBrightnessLevel"
>;

export interface SystemBrightnessSyncOptions {
  /** Runs `callback` before the next frame; returns a cancel. */
  scheduleFrame?: (callback: () => void) => () => void;
  warn?: (message: string, error: unknown) => void;
}

function defaultScheduleFrame(callback: () => void): () => void {
  if (typeof requestAnimationFrame === "function") {
    const id = requestAnimationFrame(callback);
    return () => cancelAnimationFrame(id);
  }
  const id = setTimeout(callback, 16);
  return () => clearTimeout(id);
}

function defaultWarn(message: string, error: unknown): void {
  console.warn(message, error);
}

/**
 * Makes the player's brightness the screen's:
 *
 * 1. Gives the player a handler, so `setBrightness` (the swipe) dims the
 *    screen and the player draws no scrim of its own.
 * 2. Sends levels at most once a frame, the latest one, and shows the
 *    level the screen took; when the latest one does not take, reads the
 *    screen again.
 * 3. On entering fullscreen (`enterFullscreen`), reads the brightness the
 *    screen shows: the app gives the screen back to the system brightness
 *    whenever a video leaves fullscreen, so the last level is stale.
 * 4. When the page is shown again in fullscreen (`pageShown`), sets the
 *    level chosen in this fullscreen again (the app gave the screen back
 *    while away), or reads the screen's if none was chosen.
 *
 * An answer older than a newer read or level sent is not shown. A failed
 * or empty read that is still the newest gives brightness back to the
 * scrim, and nothing more is sent to the screen.
 */
export class SystemBrightnessSync {
  readonly #player: SystemBrightnessSyncPlayer;
  readonly #brightness: PlayerSystemBrightness;
  readonly #scheduleFrame: (callback: () => void) => () => void;
  readonly #warn: (message: string, error: unknown) => void;
  #disposed = false;
  #queued: number | null = null;
  #cancelFrame: (() => void) | null = null;
  /** Counts levels sent; a read older than one is not shown. */
  #sent = 0;
  /** Counts reads; only the newest one's answer is shown. */
  #reads = 0;
  /** Brightness went back to the scrim: the screen is left alone. */
  #givenBack = false;
  /** Whether the person chose a level in this fullscreen. */
  #chosenInFullscreen = false;

  constructor(
    player: SystemBrightnessSyncPlayer,
    brightness: PlayerSystemBrightness,
    options: SystemBrightnessSyncOptions = {},
  ) {
    this.#player = player;
    this.#brightness = brightness;
    this.#scheduleFrame = options.scheduleFrame ?? defaultScheduleFrame;
    this.#warn = options.warn ?? defaultWarn;
  }

  start(): void {
    this.#player.setSystemBrightnessHandler((level) => this.#request(level));
    if (this.#player.getSnapshot().ui.fullscreen) this.enterFullscreen();
  }

  enterFullscreen(): void {
    this.#chosenInFullscreen = false;
    // A level still waiting for its frame belongs to the last fullscreen.
    this.#cancelFrame?.();
    this.#cancelFrame = null;
    this.#queued = null;
    this.#read();
  }

  /** Leaving fullscreen: the app gives the screen back to the system. */
  exitFullscreen(): void {
    this.#chosenInFullscreen = false;
    this.#cancelFrame?.();
    this.#cancelFrame = null;
    this.#queued = null;
    // Answers still on their way belong to that fullscreen: a late failed
    // read must not give brightness back for the next one.
    this.#reads += 1;
    this.#sent += 1;
  }

  pageShown(): void {
    if (
      this.#disposed ||
      this.#givenBack ||
      !this.#player.getSnapshot().ui.fullscreen
    ) {
      return;
    }
    if (this.#chosenInFullscreen) {
      this.#request(this.#player.getSnapshot().ui.brightness);
    } else {
      this.#read();
    }
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#cancelFrame?.();
    this.#cancelFrame = null;
    // The scrim may draw again (the screen's brightness was taken away):
    // the level is the screen's, not one for a scrim (see `#giveBackToScrim`).
    if (!this.#givenBack) {
      this.#player.setSystemBrightnessLevel(MAX_PLAYER_BRIGHTNESS);
    }
    this.#player.setSystemBrightnessHandler(null);
  }

  #read(): void {
    if (this.#disposed || this.#givenBack) return;
    const id = ++this.#reads;
    const sentBefore = this.#sent;
    // A newer read is coming, or the person swiped meanwhile: their level
    // is newer, and the screen shows it.
    const isStale = () =>
      this.#disposed ||
      id !== this.#reads ||
      this.#sent !== sentBefore ||
      this.#queued !== null;
    this.#brightness.get().then(
      (level) => {
        if (isStale()) return;
        if (level === null) this.#giveBackToScrim();
        else this.#player.setSystemBrightnessLevel(level);
      },
      (error: unknown) => {
        if (isStale()) return;
        this.#warn(
          "[VideoPlayer] Reading the screen brightness failed:",
          error,
        );
        this.#giveBackToScrim();
      },
    );
  }

  #giveBackToScrim(): void {
    this.#cancelFrame?.();
    this.#cancelFrame = null;
    this.#queued = null;
    this.#givenBack = true;
    // The level is the screen's (read or set), not one for a scrim: a scrim
    // at it would dim the video when nobody asked, or twice over a level
    // the screen still shows. The scrim starts undimmed, and the screen
    // goes back to the system brightness on leaving fullscreen. (Before
    // the handler goes: the level is ignored without.)
    this.#player.setSystemBrightnessLevel(MAX_PLAYER_BRIGHTNESS);
    this.#player.setSystemBrightnessHandler(null);
  }

  #request(level: number): void {
    if (this.#disposed || this.#givenBack) return;
    if (this.#player.getSnapshot().ui.fullscreen) {
      this.#chosenInFullscreen = true;
    }
    this.#queued = level;
    this.#cancelFrame ??= this.#scheduleFrame(() => this.#flush());
  }

  #flush(): void {
    this.#cancelFrame = null;
    const level = this.#queued;
    this.#queued = null;
    if (level === null || this.#disposed || this.#givenBack) return;
    const id = ++this.#sent;
    const readsBefore = this.#reads;
    // A newer level, or a newer read (entering fullscreen), has the say.
    const isLatest = () =>
      !this.#disposed &&
      !this.#givenBack &&
      id === this.#sent &&
      this.#reads === readsBefore &&
      this.#queued === null;
    this.#brightness.set(level).then(
      (shown) => {
        if (!isLatest()) return;
        // Not taken: the screen shows what it showed before.
        if (shown === null) this.#read();
        else this.#player.setSystemBrightnessLevel(shown);
      },
      (error: unknown) => {
        if (this.#disposed) return;
        this.#warn(
          "[VideoPlayer] Setting the screen brightness failed:",
          error,
        );
        if (isLatest()) this.#read();
      },
    );
  }
}

function readVisible(): boolean {
  return (
    typeof document === "undefined" || document.visibilityState !== "hidden"
  );
}

function subscribeToVisibility(onChange: () => void): () => void {
  if (typeof document === "undefined") return () => undefined;
  document.addEventListener("visibilitychange", onChange);
  return () => document.removeEventListener("visibilitychange", onChange);
}

/**
 * Makes the player's brightness the screen's while `systemBrightness` is
 * given (see `SystemBrightnessSync`); without it, the player dims the video
 * with its own scrim, as in any browser.
 */
export function usePlayerSystemBrightness(
  controller: PlayerController,
  systemBrightness: PlayerSystemBrightness | undefined,
): void {
  const syncRef = useRef<SystemBrightnessSync | null>(null);
  const fullscreen = useSyncExternalStore(
    controller.subscribe,
    () => controller.getSnapshot().ui.fullscreen,
    () => false,
  );
  const visible = useSyncExternalStore(
    subscribeToVisibility,
    readVisible,
    () => true,
  );

  useEffect(() => {
    if (!systemBrightness) return undefined;
    const sync = new SystemBrightnessSync(controller, systemBrightness);
    syncRef.current = sync;
    sync.start();
    return () => {
      sync.dispose();
      if (syncRef.current === sync) syncRef.current = null;
    };
  }, [controller, systemBrightness]);

  useEffect(() => {
    if (fullscreen) syncRef.current?.enterFullscreen();
    else syncRef.current?.exitFullscreen();
  }, [fullscreen]);

  // Not on the first render: only a page shown again after being hidden.
  const wasVisibleRef = useRef(visible);
  useEffect(() => {
    const wasVisible = wasVisibleRef.current;
    wasVisibleRef.current = visible;
    if (visible && !wasVisible) syncRef.current?.pageShown();
  }, [visible]);
}
