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
 *    took replaces the one asked for, unless a newer one was asked for
 *    meanwhile.
 * 4. Shows changes made outside the page, with the volume pill in fullscreen.
 *    An answer to a read or a level asked for before such a change is older
 *    than it and is not shown; a level still waiting for its frame is dropped.
 * 5. Reads the phone again when the latest level sent did not take, so the
 *    player does not keep showing a level the phone does not have.
 * 6. Updates a volume pill showing whenever a level from the phone is taken
 *    (after a set or a read); it never shows one that is not showing.
 *
 * A failed first read gives the volume back to the element and stops
 * following the phone, unless the phone was heard from meanwhile (a change
 * outside the page, or a level sent).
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
  /** Counts changes made outside the page; older answers are not shown. */
  #seen = 0;
  /** Counts levels taken from the phone's answers. */
  #accepted = 0;
  /** Counts reads; an answer older than one already taken is not shown. */
  #reads = 0;
  #lastReadTaken = 0;
  /** The phone's level as it last said it was. */
  #confirmed: number | null = null;
  /** The volume went back to the element: the phone is left alone. */
  #givenBack = false;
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
    if (this.#givenBack) return;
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
    const seenBefore = this.#seen;
    const acceptedBefore = this.#accepted;
    const readId = ++this.#reads;
    const isLatest = () =>
      this.#sent === sentBefore &&
      this.#seen === seenBefore &&
      this.#queued === null;
    const noAnswer = () => {
      // A failed first read counts against the phone only when nothing
      // else was heard from it meanwhile.
      if (first) {
        if (isLatest() && this.#accepted === acceptedBefore) {
          this.#giveBackToElement();
        }
        return;
      }
      if (!isLatest()) return;
      // The player may show a level the phone refused: go back to the one
      // the phone last said it had. When it never said one (no answer, no
      // change heard), the phone's volume is not there: give it back.
      if (this.#confirmed !== null) this.#show(this.#confirmed);
      else this.#giveBackToElement();
    };
    this.#volume.get().then(
      (level) => {
        if (this.#disposed || this.#givenBack) return;
        if (level === null) noAnswer();
        else if (isLatest() && readId > this.#lastReadTaken) {
          this.#lastReadTaken = readId;
          this.#accept(level);
        }
      },
      (error: unknown) => {
        if (this.#disposed || this.#givenBack) return;
        this.#warn("[VideoPlayer] Reading the system volume failed:", error);
        noAnswer();
      },
    );
  }

  #giveBackToElement(): void {
    this.#cancelFrame?.();
    this.#cancelFrame = null;
    this.#queued = null;
    this.#givenBack = true;
    this.#unsubscribe?.();
    this.#unsubscribe = null;
    this.#player.setSystemVolumeHandler(null);
  }

  #request(level: number): void {
    if (this.#disposed || this.#givenBack) return;
    this.#queued = level;
    this.#cancelFrame ??= this.#scheduleFrame(() => this.#flush());
  }

  #flush(): void {
    this.#cancelFrame = null;
    const level = this.#queued;
    this.#queued = null;
    if (level === null || this.#disposed || this.#givenBack) return;
    const id = ++this.#sent;
    const seenBefore = this.#seen;
    const isLatest = () =>
      id === this.#sent && this.#seen === seenBefore && this.#queued === null;
    this.#volume.set(level).then(
      (taken) => {
        if (this.#disposed || this.#givenBack || !isLatest()) return;
        if (taken === null) {
          this.#read(false);
          return;
        }
        this.#accept(taken);
      },
      (error: unknown) => {
        if (this.#disposed || this.#givenBack) return;
        this.#warn("[VideoPlayer] Setting the system volume failed:", error);
        if (isLatest()) this.#read(false);
      },
    );
  }

  /** Takes the phone's level as the player's, and corrects a volume pill showing. */
  #accept(level: number): void {
    this.#accepted += 1;
    this.#confirmed = level;
    this.#show(level);
  }

  /** Shows `level` as the player's, and in a volume pill showing (never a new one). */
  #show(level: number): void {
    this.#player.setSystemVolumeLevel(level);
    const hud = this.#player.getSnapshot().ui.hud;
    if (hud?.variant && VOLUME_HUD_VARIANTS.has(hud.variant)) {
      this.#player.showHud(`${Math.round(level * 100)}%`, {
        direction: hud.direction,
        level,
        variant: hud.variant,
      });
    }
  }

  #onOutsideChange(level: number): void {
    if (this.#disposed || !Number.isFinite(level)) return;
    this.#seen += 1;
    this.#confirmed = level;
    // A level still waiting for its frame is older than this change.
    this.#cancelFrame?.();
    this.#cancelFrame = null;
    this.#queued = null;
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
