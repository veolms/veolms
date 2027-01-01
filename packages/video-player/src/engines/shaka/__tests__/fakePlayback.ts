/// <reference types="node" />
/** A stand-in video element and Shaka build for tests of the real engine. */

import { setEarlyShakaPreloadSessionForTests } from "../shaka-early-preload";
import type {
  ShakaPlayerLike,
  ShakaPreloadManagerLike,
  ShakaRequestFilterLike,
  ShakaResponseFilterLike,
} from "../shaka-internal";

export const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

(globalThis as { window?: unknown }).window ??= Object.assign(
  new EventTarget(),
  {
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    location: { href: "https://x.test/" },
  },
);

export class FakeMedia extends EventTarget {
  src = "";
  currentSrc = "";
  paused = true;
  ended = false;
  currentTime = 0;
  duration = Number.NaN;
  volume = 1;
  muted = false;
  playbackRate = 1;
  defaultPlaybackRate = 1;
  readyState = 0;
  networkState = 0;
  seeking = false;
  error = null;
  textTracks = Object.assign(new EventTarget(), { length: 0 });
  buffered = { length: 0 };
  seekable = { length: 0 };
  played = { length: 0 };
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  parentElement = null;
  pause(): void {}
  async play(): Promise<void> {}
  load(): void {}
  hasAttribute(name: string): boolean {
    return name === "src" && this.src !== "";
  }
  removeAttribute(name: string): void {
    if (name === "src") this.src = "";
  }
  setAttribute(): void {}
  getAttribute(): null {
    return null;
  }
  closest(): null {
    return null;
  }
  canPlayType(): string {
    return "";
  }
  requestVideoFrameCallback(callback: () => void): number {
    setTimeout(callback, 0);
    return 0;
  }
  cancelVideoFrameCallback(): void {}
  getVideoPlaybackQuality() {
    return { totalVideoFrames: 0, droppedVideoFrames: 0 };
  }

  asVideo(): HTMLVideoElement {
    return this as unknown as HTMLVideoElement;
  }
}

/** A player's requests, as Shaka sends them: through the filters it has. */
class FakeNetworking extends EventTarget {
  readonly requestFilters = new Set<ShakaRequestFilterLike>();
  readonly responseFilters = new Set<ShakaResponseFilterLike>();
  registerRequestFilter(filter: ShakaRequestFilterLike): void {
    this.requestFilters.add(filter);
  }
  unregisterRequestFilter(filter: ShakaRequestFilterLike): void {
    this.requestFilters.delete(filter);
  }
  registerResponseFilter(filter: ShakaResponseFilterLike): void {
    this.responseFilters.add(filter);
  }
  unregisterResponseFilter(filter: ShakaResponseFilterLike): void {
    this.responseFilters.delete(filter);
  }
  /** The headers a segment request leaves with now. */
  async requestHeaders(): Promise<Record<string, string>> {
    const request = {
      uris: ["https://x.test/seg.m4s"],
      method: "GET",
      headers: {},
    };
    for (const filter of this.requestFilters) await filter(1, request);
    return request.headers;
  }
}

/** Every method the engine calls that a test does not care about. */
function lenient<T extends object>(target: T): T {
  return new Proxy(target, {
    get: (object, key) =>
      key in object
        ? Reflect.get(object, key)
        : key === "then" || key === "default"
          ? undefined
          : () => ({}),
  });
}

/** What a test of the hidden standby element needs from the page. */
export function installFakeElementClasses(): void {
  Object.assign(globalThis, {
    document: {},
    HTMLMediaElement: FakeMedia,
    HTMLVideoElement: FakeMedia,
  });
}

export function createFakeShaka() {
  const timing = {
    attachMs: 5,
    destroyMs: 0,
    /**
     * The browser never opens the media source: the attach does not end,
     * and, as in Shaka, neither does a detach, unload or destroy of that
     * player, which wait their turn behind it.
     */
    neverOpens: false,
  };
  const never = () => new Promise<never>(() => {});
  const log: string[] = [];
  const configs: Record<string, unknown>[] = [];
  const tracks: { id: number; height: number; active: boolean }[] = [];
  const players: Player[] = [];
  /** Told of every load a player starts, for a test that answers it. */
  const hooks: {
    load?: (player: Player, asset: unknown) => void | Promise<void>;
    /** Makes what a preload gives, for a test that follows it. */
    preload?: (player: Player, src: string) => unknown;
  } = {};
  let count = 0;

  class Player {
    static isBrowserSupported(): boolean {
      return true;
    }
    readonly id = ++count;
    media: FakeMedia | null = null;
    dead = false;
    loaded: unknown = null;
    readonly networking = new FakeNetworking();
    /** Its attach never ended (see `timing.neverOpens`). */
    stuck = false;

    constructor() {
      players.push(this);
    }
    async attach(media: FakeMedia): Promise<void> {
      if (this.dead) throw new Error("destroyed");
      this.media = media;
      media.src = `blob:${this.id}`;
      if (timing.neverOpens) {
        this.stuck = true;
        await never();
      }
      await sleep(timing.attachMs);
      // Its MediaSource was taken off the element before it opened: the real
      // one never gets "sourceopen".
      if (media.src !== `blob:${this.id}`) await new Promise(() => {});
    }
    async destroy(): Promise<void> {
      if (this.stuck) await never();
      if (this.dead) return;
      this.dead = true;
      const media = this.media;
      if (media) await sleep(timing.destroyMs);
      // Shaka's own order: the filters go last.
      this.networking.requestFilters.clear();
      this.networking.responseFilters.clear();
      if (!media) return;
      media.src = "";
      log.push(`destroyed ${this.id}`);
    }
    async load(asset: unknown): Promise<void> {
      this.loaded = asset;
      await hooks.load?.(this, asset);
      if (this.media) this.media.readyState = 4;
      log.push(`load ${this.id} ${String(asset)}`);
    }
    async detach(): Promise<void> {
      if (this.stuck) await never();
      await sleep(timing.destroyMs);
    }
    async unload(): Promise<void> {
      if (this.stuck) await never();
      await sleep(timing.destroyMs);
    }
    async preload(src: string): Promise<unknown> {
      if (hooks.preload) return hooks.preload(this, src);
      return { src, destroy: () => sleep(timing.destroyMs) };
    }
    configure(config: Record<string, unknown>): boolean {
      configs.push(config);
      return true;
    }
    getVariantTracks(): unknown[] {
      return tracks;
    }
    getAudioTracks(): never[] {
      return [];
    }
    getTextTracks(): never[] {
      return [];
    }
    getNetworkingEngine(): FakeNetworking {
      return this.networking;
    }
    getManifest(): null {
      return null;
    }
    readonly listeners = new Map<string, (event: object) => void>();
    addEventListener(type: string, listener: (event: object) => void): void {
      this.listeners.set(type, listener);
    }
    removeEventListener(type: string): void {
      this.listeners.delete(type);
    }
  }

  const runtime = lenient({
    Player: new Proxy(Player, {
      construct: (target) => lenient(new target()),
    }),
    polyfill: { installAll() {} },
    util: {
      Error: {
        Category: { NETWORK: 1 },
        Severity: { RECOVERABLE: 1, CRITICAL: 2 },
      },
    },
  });

  return {
    timing,
    hooks,
    log,
    /** Every player made, in order. */
    players,
    /** The qualities every player offers. */
    tracks,
    /** Every configuration given to any player, in order. */
    configs,
    /** Puts a preload of `source`, ready on its own player, in the slot. */
    preload(source: { id: string; src: string }) {
      const player = lenient(new Player());
      setEarlyShakaPreloadSessionForTests({
        manifestUrl: source.src,
        mediaKey: source.id,
        preloadedFor: source,
        player: player as unknown as ShakaPlayerLike,
        preloadPromise: Promise.resolve(
          lenient({
            manager: source.src,
          }) as unknown as ShakaPreloadManagerLike,
        ),
        consumed: false,
        speculative: true,
        ready: Promise.resolve(),
      });
      return player;
    },
    runtimeLoader:
      (delayMs = 0) =>
      async () => {
        await sleep(delayMs);
        return runtime;
      },
  };
}
