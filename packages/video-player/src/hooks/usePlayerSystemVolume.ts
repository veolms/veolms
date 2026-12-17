import { useEffect, useRef, useSyncExternalStore } from "react";
import type { PlayerController } from "../react/PlayerController";

/**
 * The phone's media volume, given to the player by a page that runs inside a
 * native app (for example through a WebView bridge). Levels are 0 to 1. The
 * phone may round a level to its own steps, so `set` resolves with the level
 * it really took. `null` from `get` or `set` means the phone gave no answer.
 */
export interface PlayerSystemVolume {
  /** Reads the phone's media volume. */
  get(): Promise<number | null>;
  /** Sets the phone's media volume; resolves with the level it took. */
  set(level: number): Promise<number | null>;
  /**
   * Calls `onChange` when the volume changed outside the page (hardware
   * keys, the system panel, another app). Returns the unsubscribe.
   */
  subscribe(onChange: (level: number) => void): () => void;
}

/** What `SystemVolumeSync` needs of the player (a `PlayerController`). */
export type SystemVolumeSyncPlayer = Pick<
  PlayerController,
  "getSnapshot" | "setSystemVolumeHandler" | "setSystemVolumeLevel" | "showHud"
>;

export interface SystemVolumeSyncOptions {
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

const VOLUME_HUD_VARIANTS = new Set(["swipe-volume", "volume"]);

/**
 * Keeps the player's volume and the phone's media volume one value:
 *
 * 1. Gives the player a handler, so the person's volume (`setUserVolume`)
 *    goes to the phone; the element's own volume rests at 1.
 * 2. Reads the phone's level on start and on `refresh` (entering fullscreen).
 * 3. Sends levels at most once a frame, the latest one; the level the phone
 *    took replaces the one asked for (a volume pill showing is updated), unless
 *    a newer one was asked for meanwhile.
 * 4. Shows changes made outside the page, with the volume pill in fullscreen.
 *
 * A failed first read gives the volume back to the element.
 */
export class SystemVolumeSync {
  readonly #player: SystemVolumeSyncPlayer;
  readonly #volume: PlayerSystemVolume;
  readonly #scheduleFrame: (callback: () => void) => () => void;
  readonly #warn: (message: string, error: unknown) => void;
  #disposed = false;
  #queued: number | null = null;
  #cancelFrame: (() => void) | null = null;
  /** Counts levels sent; an answer for an older one is not shown. */
  #sent = 0;
  #unsubscribe: (() => void) | null = null;

  constructor(
    player: SystemVolumeSyncPlayer,
    volume: PlayerSystemVolume,
    options: SystemVolumeSyncOptions = {},
  ) {
    this.#player = player;
    this.#volume = volume;
    this.#scheduleFrame = options.scheduleFrame ?? defaultScheduleFrame;
    this.#warn = options.warn ?? defaultWarn;
  }

  start(): void {
    this.#player.setSystemVolumeHandler((level) => this.#request(level));
    // Subscribed first: changes are not kept for a page that is not
    // listening yet, and the phone may only start sending them once read.
    this.#unsubscribe = this.#volume.subscribe((level) =>
      this.#onOutsideChange(level),
    );
    this.#read(true);
  }

  /** Reads the phone's level again (entering fullscreen). */
  refresh(): void {
    this.#read(false);
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#cancelFrame?.();
    this.#cancelFrame = null;
    this.#unsubscribe?.();
    this.#unsubscribe = null;
    this.#player.setSystemVolumeHandler(null);
  }

  #read(first: boolean): void {
    // An answer that comes back after the person changed the volume is
    // older than their change.
    const sentBefore = this.#sent;
    this.#volume.get().then(
      (level) => {
        if (this.#disposed) return;
        if (level === null) {
          if (first) this.#giveBackToElement();
          return;
        }
        if (this.#sent !== sentBefore || this.#queued !== null) return;
        this.#player.setSystemVolumeLevel(level);
      },
      (error: unknown) => {
        if (this.#disposed) return;
        this.#warn("[VideoPlayer] Reading the system volume failed:", error);
        if (first) this.#giveBackToElement();
      },
    );
  }

  #giveBackToElement(): void {
    this.#cancelFrame?.();
    this.#cancelFrame = null;
    this.#queued = null;
    this.#player.setSystemVolumeHandler(null);
  }

  #request(level: number): void {
    if (this.#disposed) return;
    this.#queued = level;
    this.#cancelFrame ??= this.#scheduleFrame(() => this.#flush());
  }

  #flush(): void {
    this.#cancelFrame = null;
    const level = this.#queued;
    this.#queued = null;
    if (level === null || this.#disposed) return;
    const id = ++this.#sent;
    this.#volume.set(level).then(
      (taken) => {
        if (this.#disposed || taken === null) return;
        if (id !== this.#sent || this.#queued !== null) return;
        this.#player.setSystemVolumeLevel(taken);
        const hud = this.#player.getSnapshot().ui.hud;
        if (hud?.variant && VOLUME_HUD_VARIANTS.has(hud.variant)) {
          this.#player.showHud(`${Math.round(taken * 100)}%`, {
            direction: hud.direction,
            level: taken,
            variant: hud.variant,
          });
        }
      },
      (error: unknown) => {
        if (this.#disposed) return;
        this.#warn("[VideoPlayer] Setting the system volume failed:", error);
      },
    );
  }

  #onOutsideChange(level: number): void {
    if (this.#disposed || !Number.isFinite(level)) return;
    const { ui } = this.#player.getSnapshot();
    if (ui.systemVolume === level) return;
    this.#player.setSystemVolumeLevel(level);
    if (ui.fullscreen) {
      this.#player.showHud(`${Math.round(level * 100)}%`, {
        level,
        variant: "swipe-volume",
      });
    }
  }
}

/**
 * Makes the player's volume the phone's media volume while `systemVolume`
 * is given (see `SystemVolumeSync`); without it, the element's volume is the
 * player's, as in any browser.
 */
export function usePlayerSystemVolume(
  controller: PlayerController,
  systemVolume: PlayerSystemVolume | undefined,
): void {
  const syncRef = useRef<SystemVolumeSync | null>(null);
  const fullscreen = useSyncExternalStore(
    controller.subscribe,
    () => controller.getSnapshot().ui.fullscreen,
    () => false,
  );

  useEffect(() => {
    if (!systemVolume) return undefined;
    const sync = new SystemVolumeSync(controller, systemVolume);
    syncRef.current = sync;
    sync.start();
    return () => {
      sync.dispose();
      if (syncRef.current === sync) syncRef.current = null;
    };
  }, [controller, systemVolume]);

  // The phone's volume may have changed while the page could not hear it.
  useEffect(() => {
    if (fullscreen) syncRef.current?.refresh();
  }, [fullscreen]);
}
