import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import type { PlayerController } from "../react/PlayerController";

export interface PlaybackWakeLockSentinel {
  readonly released?: boolean;
  release(): Promise<void>;
  addEventListener?(type: "release", listener: () => void): void;
  removeEventListener?(type: "release", listener: () => void): void;
}

export interface PlaybackWakeLockEnvironment {
  requestWakeLock?: (
    type: "screen",
  ) => Promise<PlaybackWakeLockSentinel | null>;
  getVisibilityState?: () => DocumentVisibilityState;
  subscribeVisibility?: (listener: () => void) => () => void;
  onKeepScreenOnChange?: (active: boolean) => void;
}

function defaultRequestWakeLock(
  type: "screen",
): Promise<PlaybackWakeLockSentinel | null> {
  if (typeof navigator === "undefined") return Promise.resolve(null);
  const wakeLock = (
    navigator as Navigator & {
      wakeLock?: {
        request?: (kind: "screen") => Promise<PlaybackWakeLockSentinel>;
      };
    }
  ).wakeLock;
  if (!wakeLock?.request) return Promise.resolve(null);
  return wakeLock.request(type);
}

function defaultVisibilityState(): DocumentVisibilityState {
  if (typeof document === "undefined") return "visible";
  return document.visibilityState ?? "visible";
}

function defaultSubscribeVisibility(listener: () => void): () => void {
  if (typeof document === "undefined") return () => undefined;
  document.addEventListener("visibilitychange", listener);
  return () => document.removeEventListener("visibilitychange", listener);
}

/**
 * Coordinates the Web Screen Wake Lock API and an optional host keep-screen-on
 * bridge callback while playback is active and visible. Handles visibility
 * switches, unexpected sentinel releases, and async acquisition races safely.
 */
export class PlaybackWakeLockManager {
  readonly #requestWakeLock: (
    type: "screen",
  ) => Promise<PlaybackWakeLockSentinel | null>;
  readonly #getVisibilityState: () => DocumentVisibilityState;
  readonly #onKeepScreenOnChange: ((active: boolean) => void) | undefined;
  readonly #unsubscribeVisibility: () => void;

  #playingWanted = false;
  #disposed = false;
  #generation = 0;
  #requestInFlight = false;
  #sentinel: PlaybackWakeLockSentinel | null = null;
  #releaseHandler: (() => void) | null = null;
  #lastNotifiedActive: boolean | null = null;

  constructor(env: PlaybackWakeLockEnvironment = {}) {
    this.#requestWakeLock = env.requestWakeLock ?? defaultRequestWakeLock;
    this.#getVisibilityState = env.getVisibilityState ?? defaultVisibilityState;
    this.#onKeepScreenOnChange = env.onKeepScreenOnChange;
    const subscribe = env.subscribeVisibility ?? defaultSubscribeVisibility;
    this.#unsubscribeVisibility = subscribe(() => {
      void this.#sync();
    });
  }

  get hasActiveSentinel(): boolean {
    return Boolean(this.#sentinel && !this.#sentinel.released);
  }

  setPlaying(playing: boolean): void {
    if (this.#disposed) return;
    this.#playingWanted = playing;
    void this.#sync();
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#playingWanted = false;
    this.#generation += 1;
    this.#unsubscribeVisibility();
    this.#notifyHost(false);
    void this.#releaseCurrentSentinel();
  }

  #notifyHost(active: boolean): void {
    if (this.#lastNotifiedActive === active) return;
    this.#lastNotifiedActive = active;
    this.#onKeepScreenOnChange?.(active);
  }

  async #releaseCurrentSentinel(): Promise<void> {
    const sentinel = this.#sentinel;
    const handler = this.#releaseHandler;
    this.#sentinel = null;
    this.#releaseHandler = null;
    if (!sentinel) return;
    if (handler) {
      try {
        sentinel.removeEventListener?.("release", handler);
      } catch {
        // Ignore cleanup listener failures.
      }
    }
    if (!sentinel.released) {
      await sentinel.release().catch(() => undefined);
    }
  }

  async #sync(): Promise<void> {
    const shouldHold =
      !this.#disposed &&
      this.#playingWanted &&
      this.#getVisibilityState() === "visible";

    this.#notifyHost(shouldHold);

    if (!shouldHold) {
      this.#generation += 1;
      await this.#releaseCurrentSentinel();
      return;
    }

    if (this.hasActiveSentinel || this.#requestInFlight) {
      return;
    }

    const generation = ++this.#generation;
    this.#requestInFlight = true;
    try {
      const sentinel = await this.#requestWakeLock("screen").catch(() => null);
      this.#requestInFlight = false;
      if (!sentinel) return;

      const stillNeeded =
        !this.#disposed &&
        generation === this.#generation &&
        this.#playingWanted &&
        this.#getVisibilityState() === "visible";

      if (!stillNeeded) {
        if (!sentinel.released) {
          await sentinel.release().catch(() => undefined);
        }
        return;
      }

      const handleRelease = () => {
        if (this.#sentinel !== sentinel) return;
        this.#sentinel = null;
        this.#releaseHandler = null;
      };
      this.#sentinel = sentinel;
      this.#releaseHandler = handleRelease;
      sentinel.addEventListener?.("release", handleRelease);
    } catch {
      this.#requestInFlight = false;
    }
  }
}

/**
 * Keeps the screen awake while `controller` is actively playing media
 * (including momentary buffering holds) and releases cleanly on pause/end/unmount.
 */
export function usePlaybackWakeLock(
  controller: PlayerController,
  enabled: boolean,
  onKeepScreenOnChange?: (active: boolean) => void,
): void {
  const onChangeRef = useRef(onKeepScreenOnChange);
  const managerRef = useRef<PlaybackWakeLockManager | null>(null);

  useEffect(() => {
    onChangeRef.current = onKeepScreenOnChange;
  }, [onKeepScreenOnChange]);

  const getShouldKeepAwake = useCallback(() => {
    if (!enabled) return false;
    const { media } = controller.getSnapshot();
    return media.lifecycle === "ready" && !media.paused && !media.ended;
  }, [controller, enabled]);

  const shouldKeepAwake = useSyncExternalStore(
    controller.subscribe,
    getShouldKeepAwake,
    () => false,
  );

  useEffect(() => {
    if (!enabled) return undefined;
    const manager = new PlaybackWakeLockManager({
      onKeepScreenOnChange: (active) => onChangeRef.current?.(active),
    });
    managerRef.current = manager;
    return () => {
      manager.dispose();
      if (managerRef.current === manager) managerRef.current = null;
    };
  }, [controller, enabled]);

  useEffect(() => {
    managerRef.current?.setPlaying(shouldKeepAwake);
  }, [shouldKeepAwake]);
}
