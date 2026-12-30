import {
  getKnownLinkBandwidth,
  getNextShakaMeasuredBandwidth,
  getShakaStartupBandwidthEstimate,
  readDashStartNeeds,
  rememberedLowerHeight,
  startNeedEnd,
  startNeedMaxHeight,
} from "@veolms/video-player/shaka-preload";
import {
  PREFERRED_AUDIO_CODECS,
  preferredVideoCodecs,
} from "@veolms/video-player/codec-choice";
import { startAutoLimit } from "@veolms/video-player/start-limit";
import type { VideoPlaybackBootstrap } from "@veolms/contracts/video-playback";
import {
  chooseHlsVariant,
  planDashWarm,
  planHlsWarm,
  splitMediaUrl,
  type WarmPlanOptions,
} from "./cdnWarmPlan";
import {
  appendLearningHlsCacheVersion,
  toAbsoluteLearningMediaUrl,
} from "./learningHlsConstants";
import { createLearningHlsPreloadSource } from "./learningHlsPreloadSource";

/**
 * Asks the CDN to have a lesson's first pieces ready near the learner before
 * the player asks for them: the CDN reads them from storage into its cache
 * and answers at once, sending no video. It costs the learner a request of a
 * few hundred bytes, so it is done where preloading the video itself is too
 * much (a weak device, a slow link).
 *
 * Only where the build says the CDN can (`VITE_CDN_WARM=on`): a CDN without
 * the endpoint would answer each request with an error. Every failure is
 * silent; the player then fetches the pieces itself, as always.
 */

/** The CDN takes at most this many files per request. */
const FILES_PER_REQUEST = 12;
/** A guess (a hover, the next lesson): the start only. */
const GUESS_WINDOW_SECONDS = 30;
/** The lesson being opened: as much as the player fetches at first. */
const OPEN_WINDOW_SECONDS = 60;
/** A file asked for this recently is in the CDN's cache. */
const REMEMBER_MS = 10 * 60_000;
const MAX_REMEMBERED = 2_000;
const PLAYLIST_LIMIT_MS = 8_000;

const askedAt = new Map<string, number>();

function enabled(): boolean {
  return (
    typeof window !== "undefined" && import.meta.env.VITE_CDN_WARM === "on"
  );
}

/** The files not asked for lately, marked as asked for. */
function takeNew(urls: readonly string[]): string[] {
  const now = Date.now();
  if (askedAt.size > MAX_REMEMBERED) askedAt.clear();
  return urls.filter((url) => {
    const last = askedAt.get(url);
    if (last !== undefined && now - last < REMEMBER_MS) return false;
    askedAt.set(url, now);
    return true;
  });
}

function canPlayAudio(codecs: string): boolean {
  try {
    const source = globalThis as {
      MediaSource?: { isTypeSupported: (type: string) => boolean };
      ManagedMediaSource?: { isTypeSupported: (type: string) => boolean };
    };
    const support = source.MediaSource ?? source.ManagedMediaSource;
    return support
      ? support.isTypeSupported(`audio/mp4; codecs="${codecs}"`)
      : true;
  } catch {
    return true;
  }
}

/** The address the player itself fetches a playlist at, token and all. */
function playerPlaylistUrl(url: string, token: string): string {
  const request = { type: "manifest" as const, uris: [url] };
  appendLearningHlsCacheVersion(
    request as Parameters<typeof appendLearningHlsCacheVersion>[0],
  );
  const withToken = new URL(request.uris[0] ?? url);
  withToken.searchParams.set("t", token);
  return withToken.toString();
}

/** A playlist as text, or null. The player's own request may reuse it. */
async function fetchPlaylist(
  url: string,
  token: string,
): Promise<string | null> {
  const response = await fetch(playerPlaylistUrl(url, token), {
    credentials: "omit",
    signal: AbortSignal.timeout(PLAYLIST_LIMIT_MS),
  });
  return response.ok ? await response.text() : null;
}

/**
 * The files a lesson's player asks for first, by its own rules.
 * `forPlayer`: for the player that opens the lesson once the video playing now
 * is stopped, not for the early preload the CDN is warmed for. Only that
 * player starts from what the playing one measured, and keeps to its limits
 * for a heavy opening and for a lesson it could not decode higher here.
 */
export async function planFiles(
  bootstrap: VideoPlaybackBootstrap,
  token: string,
  windowSeconds: number,
  laterHeight: number | undefined,
  forPlayer = false,
): Promise<string[]> {
  const manifestUrl = toAbsoluteLearningMediaUrl(bootstrap.manifestUrl);
  // Where and at what quality the player will start: its own rules.
  const { id, src, startTime, streaming, kind } =
    createLearningHlsPreloadSource({
      manifestUrl: bootstrap.manifestUrl,
      mediaKey: bootstrap.mediaKey,
      playerSwitchesOff: bootstrap.playerSwitchesOff,
    });
  const settings = streaming as {
    stepDownReachesScreen?: boolean;
    preferredVideoHeight?: number;
    holdVideoHeight?: number;
    abrRestrictions?: { maxHeight?: number };
  };
  // The codecs the player will choose (codec-choice.ts), by the same key.
  const lessonKey = id ?? src.split("?")[0]!;
  const videoCodecs = preferredVideoCodecs(lessonKey);
  // Its limit on the picture while a heavy opening plays (start-need.ts).
  const needs = readDashStartNeeds(
    bootstrap.inlinedMasterManifest,
    videoCodecs,
  );
  const openingMaxHeight =
    forPlayer && startTime < startNeedEnd(needs)
      ? startNeedMaxHeight(needs, getKnownLinkBandwidth())
      : null;
  const decodeMaxHeight =
    (forPlayer ? rememberedLowerHeight(lessonKey) : null) ?? Infinity;
  const height = settings.preferredVideoHeight ?? settings.holdVideoHeight;
  const options: WarmPlanOptions = {
    startSeconds: startTime,
    windowSeconds,
    height: height && Math.min(height, decodeMaxHeight),
    bandwidthEstimate: getShakaStartupBandwidthEstimate(
      forPlayer ? getNextShakaMeasuredBandwidth() : undefined,
    ),
    maxHeight: Math.min(
      decodeMaxHeight,
      settings.abrRestrictions?.maxHeight ?? Infinity,
      openingMaxHeight ?? Infinity,
      (settings.stepDownReachesScreen !== false
        ? startAutoLimit(videoCodecs, bootstrap.inlinedMasterManifest)
        : null) ?? Infinity,
    ),
    canPlayAudio,
    videoCodecs,
    audioCodecs: PREFERRED_AUDIO_CODECS,
  };
  // Not inlined for every lesson (a large manifest, a video just encoded).
  const manifest =
    bootstrap.inlinedMasterManifest ??
    (await fetchPlaylist(manifestUrl, token));
  if (!manifest) return [];
  const resolve = (base: string) => (file: string) =>
    new URL(file, base).toString();
  // What it starts at, then what it steps up to when that is known.
  const plans =
    laterHeight && !options.height
      ? [options, { ...options, height: laterHeight }]
      : [options];
  if (kind === "dash") {
    return plans.flatMap((plan) =>
      planDashWarm(manifest, plan).map(resolve(manifestUrl)),
    );
  }
  const files: string[] = [];
  const seen = new Set<string>();
  for (const plan of plans) {
    const variant = chooseHlsVariant(manifest, plan);
    if (!variant || seen.has(variant)) continue;
    seen.add(variant);
    const variantUrl = new URL(variant, manifestUrl).toString();
    const playlist = await fetchPlaylist(variantUrl, token);
    if (playlist) {
      files.push(...planHlsWarm(playlist, plan).map(resolve(variantUrl)));
    }
  }
  return files;
}

async function warm(
  bootstrap: VideoPlaybackBootstrap,
  windowSeconds: number,
  laterHeight?: number,
): Promise<void> {
  const token = bootstrap.segmentToken;
  // A public video has no token, and only a token's own files are warmed.
  // Veo Media's delivery server (pathToken) has no warm-up endpoint.
  if (!enabled() || !token || bootstrap.pathToken) return;
  const urls = takeNew(
    await planFiles(bootstrap, token, windowSeconds, laterHeight),
  );
  for (let from = 0; from < urls.length; from += FILES_PER_REQUEST) {
    let base: string | null = null;
    const query = new URLSearchParams({ t: token });
    for (const url of urls.slice(from, from + FILES_PER_REQUEST)) {
      const file = splitMediaUrl(url);
      if (!file) continue;
      base ??= file.base;
      query.append("p", file.key);
    }
    if (!base) continue;
    void fetch(`${base}/__warm?${query.toString()}`, {
      credentials: "omit",
      cache: "no-store",
      keepalive: true,
    }).catch(() => undefined);
  }
}

/** For the lesson being opened. Never rejects. */
export async function warmOpenedLesson(
  bootstrap: VideoPlaybackBootstrap,
): Promise<void> {
  await warm(bootstrap, OPEN_WINDOW_SECONDS).catch(() => undefined);
}

/** For a lesson likely to be opened next. Never rejects. */
export async function warmLikelyLesson(
  bootstrap: VideoPlaybackBootstrap,
  laterHeight?: number,
): Promise<void> {
  await warm(bootstrap, GUESS_WINDOW_SECONDS, laterHeight).catch(
    () => undefined,
  );
}
