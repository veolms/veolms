/**
 * The collector: one function, run in the page before any of the page's own
 * scripts (Playwright `addInitScript`). It only watches and reports; the
 * one thing it changes is what the page is told about the device, when a
 * case asks for that.
 *
 * It must stay self-contained: Playwright sends its source text to the
 * browser, so nothing from outside the function exists there.
 *
 * What it sends, through the `__playerGateReport` binding, as JSON
 * `[kind, timeOrigin, payload]`:
 *   "ev" one event  { t, kind, name, id?, standby?, ct?, detail? }
 *   "sm" readings   [{ t, path, root, video, ... }]   (see types.ts: Sample)
 * `t` is milliseconds since `timeOrigin`. A page load starts a new
 * `timeOrigin`, which is how the other side counts reloads.
 */

export interface CollectorConfig {
  /** Milliseconds between two readings. */
  sampleMs: number;
  /** Tell the page it has this many processor threads. */
  cores?: number;
  /** Tell the page it has this much memory, in GB. */
  memoryGb?: number;
}

export function collector(config: CollectorConfig): void {
  if (window.top !== window) return;
  if (location.protocol !== "http:" && location.protocol !== "https:") return;

  if (config.cores) {
    Object.defineProperty(Navigator.prototype, "hardwareConcurrency", {
      get: () => config.cores,
      configurable: true,
    });
  }
  if (config.memoryGb) {
    Object.defineProperty(Navigator.prototype, "deviceMemory", {
      get: () => config.memoryGb,
      configurable: true,
    });
  }

  const origin = performance.timeOrigin;
  const now = () => Math.round(performance.now());
  const send = (kind: string, payload: unknown) => {
    try {
      (
        window as unknown as { __playerGateReport: (message: string) => void }
      ).__playerGateReport(JSON.stringify([kind, origin, payload]));
    } catch {
      // The binding is gone while the page unloads.
    }
  };
  const event = (kind: string, name: string, more?: object) =>
    send("ev", { t: now(), kind, name, ...more });

  event("doc", location.pathname);

  // The player tells registered hooks when its streaming library is loaded
  // (packages/video-player: shaka-runtime-hooks.ts). Remember every player
  // made from it, to ask which track and codec it plays.
  interface LibraryPlayer {
    getMediaElement?: () => unknown;
    getVariantTracks?: () => {
      active?: boolean;
      height?: number;
      videoCodec?: string;
    }[];
    getStats?: () => { estimatedBandwidth?: number };
    getConfiguration?: () => { abr?: { enabled?: boolean } };
    getManifestType?: () => string;
    getAssetUri?: () => string | null;
    addEventListener?: (name: string, listener: (e: unknown) => void) => void;
  }
  const players: LibraryPlayer[] = [];
  const remember = (player: LibraryPlayer) => {
    if (players.includes(player)) return;
    players.push(player);
    try {
      player.addEventListener?.("error", (raw) => {
        const detail = (raw as { detail?: Record<string, unknown> }).detail;
        event("player-error", String(detail?.code ?? "?"), {
          detail: { severity: detail?.severity, category: detail?.category },
        });
      });
    } catch {
      // Not every build lets an outsider listen.
    }
  };
  const onLibrary = (library: unknown) => {
    try {
      const module = library as {
        default?: { Player?: { prototype: Record<string, unknown> } };
        Player?: { prototype: Record<string, unknown> };
      };
      const Player = (module?.default ?? module)?.Player;
      if (!Player || Player.prototype.__playerGate) return;
      Player.prototype.__playerGate = true;
      for (const name of ["attach", "load"]) {
        const original = Player.prototype[name];
        if (typeof original !== "function") continue;
        Player.prototype[name] = function (
          this: LibraryPlayer,
          ...args: unknown[]
        ) {
          remember(this);
          return (original as (...a: unknown[]) => unknown).apply(this, args);
        };
      }
    } catch {
      // Without the hook the readings simply carry no track.
    }
  };
  try {
    (globalThis as unknown as Record<symbol, unknown>)[
      Symbol.for("veolms.video-player.shaka-runtime-hooks")
    ] = {
      hooks: new Set([onLibrary]),
      loaded: false,
      runtimeModule: undefined,
    };
  } catch {
    // As above.
  }

  // Media events and drawn frames of every video element.
  const MEDIA_EVENTS = [
    "loadstart",
    "loadedmetadata",
    "loadeddata",
    "canplay",
    "play",
    "playing",
    "pause",
    "waiting",
    "stalled",
    "seeking",
    "seeked",
    "emptied",
    "error",
    "ended",
    "abort",
    "ratechange",
    "resize",
  ];
  interface Watched {
    id: number;
    frames: number;
    frameT?: number;
    awaitingFirstFrame: boolean;
  }
  const watched = new WeakMap<HTMLVideoElement, Watched>();
  let nextId = 0;
  const isStandby = (video: HTMLVideoElement) =>
    video.hasAttribute("data-player-standby");
  const watch = (video: HTMLVideoElement) => {
    if (watched.has(video)) return;
    const state: Watched = {
      id: ++nextId,
      frames: 0,
      awaitingFirstFrame: true,
    };
    watched.set(video, state);
    for (const name of MEDIA_EVENTS) {
      video.addEventListener(
        name,
        () => {
          if (name === "emptied" || name === "loadstart") {
            state.awaitingFirstFrame = true;
          }
          event("media", name, {
            id: state.id,
            standby: isStandby(video),
            ct: Math.round(video.currentTime * 100) / 100,
            detail: { rs: video.readyState, h: video.videoHeight },
          });
        },
        true,
      );
    }
    if (typeof video.requestVideoFrameCallback === "function") {
      const onFrame = (_time: number, frame: VideoFrameCallbackMetadata) => {
        state.frames += 1;
        state.frameT = frame.mediaTime;
        if (state.awaitingFirstFrame) {
          state.awaitingFirstFrame = false;
          event("first-frame", "", {
            id: state.id,
            standby: isStandby(video),
            ct: Math.round(frame.mediaTime * 100) / 100,
            detail: { h: frame.height },
          });
        }
        video.requestVideoFrameCallback(onFrame);
      };
      video.requestVideoFrameCallback(onFrame);
    }
  };
  new MutationObserver(() =>
    document.querySelectorAll("video").forEach(watch),
  ).observe(document, { childList: true, subtree: true });

  // The player's own marks ("veo:..." User Timing marks) with their detail.
  try {
    new PerformanceObserver((list) => {
      for (const mark of list.getEntries()) {
        if (!mark.name.startsWith("veo:")) continue;
        send("ev", {
          t: Math.round(mark.startTime),
          kind: "mark",
          name: mark.name.slice(4),
          detail: (mark as PerformanceMark).detail ?? null,
        });
      }
    }).observe({ type: "mark", buffered: true });
  } catch {
    // A browser without User Timing observers: no marks.
  }

  // A number for a lesson file's address: the address itself never leaves
  // the page. Without its query and its token, so a renewed token keeps it.
  const assetNumber = (uri: string): number | undefined => {
    if (!uri) return undefined;
    const plain = (uri.split(/[?#]/u)[0] ?? "").replace(
      /\/t\/[^/]+\//gu,
      "/t/_/",
    );
    let hash = 2166136261;
    for (let index = 0; index < plain.length; index++) {
      hash = Math.imul(hash ^ plain.charCodeAt(index), 16777619);
    }
    return hash >>> 0;
  };

  // Readings.
  const MAIN_VIDEO = "video:not([data-player-standby])";
  let batch: object[] = [];
  let tick = 0;
  const perSecond = Math.max(1, Math.round(1000 / config.sampleMs));
  setInterval(() => {
    tick += 1;
    const root = document.querySelector("[data-video-player-root]");
    const reading: Record<string, unknown> = {
      t: now(),
      path: location.pathname,
      root: Boolean(root),
      video: false,
      visible: document.visibilityState === "visible",
    };
    if (document.querySelector("[data-lesson-opening]")) reading.opening = true;
    // The page's notice in the player's place (a refused lesson, a lesson
    // that failed to open): there, with a size and words in its heading.
    const notice = document.querySelector(
      "[data-learning-playback-gate]:not([data-learning-playback-gate='pending'])",
    );
    const noticeBox = notice?.getBoundingClientRect();
    if (
      notice &&
      noticeBox &&
      noticeBox.width > 0 &&
      noticeBox.height > 0 &&
      notice.querySelector("h1, h2, h3")?.textContent?.trim()
    ) {
      reading.notice = notice.getAttribute("data-learning-playback-gate");
    }
    if (root) {
      // The player's error message (its own screen, or the notice the
      // lesson page shows in its place): there, with a size, and its
      // button on top. The button, because the notice lets presses beside
      // it through, and such an element is never "on top" for the browser.
      const message = root.querySelector(
        "[data-video-player-error-overlay], [role='alert']",
      );
      const box = message?.getBoundingClientRect();
      if (message && box && box.width > 0 && box.height > 0) {
        reading.error = true;
        const press = (
          message.querySelector("button, a") ?? message
        ).getBoundingClientRect();
        const top = document.elementFromPoint(
          press.left + press.width / 2,
          press.top + press.height / 2,
        );
        reading.errorCovered = !(top && message.contains(top));
      }
      const loader = root.querySelector(
        "[data-video-player-buffering-visible]",
      );
      reading.loader =
        loader?.getAttribute("data-video-player-buffering-visible") === "true";
      const video = root.querySelector<HTMLVideoElement>(MAIN_VIDEO);
      if (video) {
        watch(video);
        const state = watched.get(video);
        const style = getComputedStyle(video);
        let ahead = 0;
        const ranges = video.buffered;
        for (let index = 0; index < ranges.length; index++) {
          if (
            ranges.start(index) <= video.currentTime + 0.25 &&
            ranges.end(index) > video.currentTime
          ) {
            ahead = ranges.end(index) - video.currentTime;
          }
        }
        const quality = video.getVideoPlaybackQuality?.();
        Object.assign(reading, {
          video: true,
          id: state?.id,
          ct: Math.round(video.currentTime * 1000) / 1000,
          rs: video.readyState,
          paused: video.paused,
          seeking: video.seeking,
          ended: video.ended,
          duration: Number.isFinite(video.duration)
            ? Math.round(video.duration)
            : undefined,
          rate: video.playbackRate,
          h: video.videoHeight,
          hidden:
            style.visibility === "hidden" ||
            style.opacity === "0" ||
            style.display === "none",
          ahead: Math.round(ahead * 10) / 10,
          frames: state?.frames ?? 0,
          frameT:
            state?.frameT === undefined
              ? undefined
              : Math.round(state.frameT * 1000) / 1000,
          muted: video.muted,
          volume: Math.round(video.volume * 100) / 100,
          audioBytes: (video as { webkitAudioDecodedByteCount?: number })
            .webkitAudioDecodedByteCount,
          decoded: quality?.totalVideoFrames,
          dropped: quality?.droppedVideoFrames,
        });
        const player = players.find((candidate) => {
          try {
            return candidate.getMediaElement?.() === video;
          } catch {
            return false;
          }
        });
        try {
          reading.file = assetNumber(player?.getAssetUri?.() ?? "");
        } catch {
          // A player being taken down: no file.
        }
        if (tick % perSecond === 0) {
          try {
            const tracks = player?.getVariantTracks?.() ?? [];
            const track = tracks.find((candidate) => candidate.active);
            if (player && track) {
              reading.track = {
                height: track.height ?? 0,
                top: Math.max(...tracks.map((t) => t.height ?? 0)),
                codec: String(track.videoCodec ?? "").slice(0, 4),
                auto: Boolean(player.getConfiguration?.().abr?.enabled),
                estimate: Math.round(
                  player.getStats?.().estimatedBandwidth ?? 0,
                ),
                manifest: String(player.getManifestType?.() ?? ""),
                asset: assetNumber(player.getAssetUri?.() ?? ""),
              };
            }
          } catch {
            // A player in the middle of a load answers nothing.
          }
        }
      }
    }
    batch.push(reading);
    if (batch.length >= 5) {
      send("sm", batch);
      batch = [];
    }
  }, config.sampleMs);
  window.addEventListener("pagehide", () => {
    if (batch.length) send("sm", batch);
    batch = [];
  });
}
