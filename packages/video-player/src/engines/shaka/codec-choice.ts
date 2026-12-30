/**
 * Which video and sound codec a lesson plays in on this device (2 Dec 2026).
 *
 * A lesson's DASH manifest can hold two video sets of the same heights:
 * H.264 (`avc1`, listed first) and AV1 (`av01`, about half the bytes), and
 * two sound sets: Opus and AAC 96 kbps (`mp4a`). Left to itself, Shaka keeps
 * the cheaper set at every height wherever the browser says it can decode
 * it: AV1 even where only software decodes it (a phone heating up and
 * dropping frames), and sometimes a mix of codecs across heights.
 *
 * Here the device decides once, and every lesson follows:
 *   - AV1 where `decodingInfo` says it decodes 1080p in hardware
 *     (`powerEfficient`). Not in software, however smooth it says that is:
 *     older computers then could not keep up, and phones heat up.
 *   - H.264 on Apple's own browsers, where Shaka decrypts locked lessons
 *     in page script and AV1 then does not decode (`decryptsInScript`).
 *   - H.264 everywhere else, and until the check has answered once.
 *   - Opus first, AAC where Opus does not play (Shaka has already dropped
 *     what the browser cannot decode; the order picks among the rest).
 * A lesson whose AV1 fails (a decode error, or a picture that stops) plays
 * H.264 from then on (30 days); a second lesson with a decode error turns
 * AV1 off on this device (30 days).
 *
 * For testing, `?videoCodec=av1` (or `h264`, or `auto` to clear) in the
 * page address sets an override for this tab.
 *
 * No Shaka here: the CDN warm-up and the early preload read it too.
 */

export type VideoCodecChoice = "av1" | "h264";

export interface VideoCodecDecision {
  choice: VideoCodecChoice;
  /** Why: "hardware", "script-decryption", "not-supported", ... */
  reason: string;
  /** Whether high-frame-rate/speed AV1 decoding (60fps) passed MediaCapabilities. */
  highRateSmooth?: boolean;
  /** When it was decided (ms since 1970). */
  at: number;
}

/** Codec prefixes as they start a DASH `codecs` value. */
export const AV1_CODEC_PREFIX = "av01";
export const H264_CODEC_PREFIX = "avc1";
export const OPUS_CODEC_PREFIX = "opus";
export const AAC_CODEC_PREFIX = "mp4a";

/** Sound: Opus first, then AAC. */
export const PREFERRED_AUDIO_CODECS: readonly string[] = [
  OPUS_CODEC_PREFIX,
  AAC_CODEC_PREFIX,
];

/** What the device check asks for: the 1080p rendition of a lesson at 30fps. */
export const AV1_CHECK_CONFIGURATION = {
  type: "media-source",
  video: {
    contentType: 'video/mp4; codecs="av01.0.08M.08"',
    width: 1920,
    height: 1080,
    bitrate: 1_000_000,
    framerate: 30,
  },
} as const;

/** High-speed / high-FPS probe (~2x at 30fps or 60fps @ 1x) for headroom context. */
export const AV1_HIGH_SPEED_CHECK_CONFIGURATION = {
  type: "media-source",
  video: {
    contentType: 'video/mp4; codecs="av01.0.08M.08"',
    width: 1920,
    height: 1080,
    bitrate: 2_000_000,
    framerate: 60,
  },
} as const;

export interface MediaCapabilityInfoLike {
  supported: boolean;
  smooth: boolean;
  powerEfficient: boolean;
}

export interface PlaybackCapabilityQuery {
  codec: string;
  width: number;
  height: number;
  bitrate?: number | null;
  frameRate?: number | null;
  playbackRate?: number | null;
}

export interface PlaybackCapabilityResult extends MediaCapabilityInfoLike {
  effectiveFrameRate: number;
}

const MIN_CHECK_FPS = 1;
const MAX_CHECK_FPS = 240;
const DEFAULT_SOURCE_FPS = 30;
const DEFAULT_CHECK_BITRATE = 1_000_000;

/**
 * Builds a MediaCapabilities configuration reflecting a stream's actual source
 * FPS and current playback rate (with scaled decoded bitrate).
 */
export function buildPlaybackCapabilityConfig(query: PlaybackCapabilityQuery): {
  type: "media-source";
  video: {
    contentType: string;
    width: number;
    height: number;
    bitrate: number;
    framerate: number;
  };
  effectiveFrameRate: number;
} {
  const sourceFps =
    typeof query.frameRate === "number" &&
    Number.isFinite(query.frameRate) &&
    query.frameRate > 0
      ? query.frameRate
      : DEFAULT_SOURCE_FPS;
  const speed =
    typeof query.playbackRate === "number" &&
    Number.isFinite(query.playbackRate) &&
    query.playbackRate > 0
      ? query.playbackRate
      : 1;
  const effectiveFrameRate = Math.min(
    MAX_CHECK_FPS,
    Math.max(MIN_CHECK_FPS, Math.round(sourceFps * speed * 100) / 100),
  );
  const baseBitrate =
    typeof query.bitrate === "number" &&
    Number.isFinite(query.bitrate) &&
    query.bitrate > 0
      ? query.bitrate
      : DEFAULT_CHECK_BITRATE;
  const width =
    typeof query.width === "number" && query.width > 0
      ? Math.round(query.width)
      : 1920;
  const height =
    typeof query.height === "number" && query.height > 0
      ? Math.round(query.height)
      : 1080;

  return {
    type: "media-source",
    video: {
      contentType: `video/mp4; codecs="${query.codec}"`,
      width,
      height,
      bitrate: Math.round(baseBitrate * Math.max(1, speed)),
      framerate: effectiveFrameRate,
    },
    effectiveFrameRate,
  };
}

/**
 * Queries `MediaCapabilities.decodingInfo()` for the requested codec, resolution,
 * actual source FPS, and playback speed. Returns null if unavailable or rejected.
 */
export async function queryPlaybackCodecCapability(
  query: PlaybackCapabilityQuery,
  mediaCapabilities: {
    decodingInfo?: (
      config: MediaDecodingConfiguration,
    ) => Promise<MediaCapabilityInfoLike>;
  } | null = globalThis.navigator?.mediaCapabilities ?? null,
): Promise<PlaybackCapabilityResult | null> {
  if (!mediaCapabilities?.decodingInfo) return null;
  const built = buildPlaybackCapabilityConfig(query);
  try {
    const info = await mediaCapabilities.decodingInfo({
      type: built.type,
      video: built.video,
    } as unknown as MediaDecodingConfiguration);
    return {
      supported: Boolean(info.supported),
      smooth: Boolean(info.smooth),
      powerEfficient: Boolean(info.powerEfficient),
      effectiveFrameRate: built.effectiveFrameRate,
    };
  } catch {
    return null;
  }
}

/**
 * Compares AV1 vs H.264 capability at an effective `sourceFps * playbackRate`
 * to decide whether AV1 still fits or H.264 should take over when strained.
 */
export function evaluateCodecSpeedCapability(
  av1Info: MediaCapabilityInfoLike | null,
  h264Info: MediaCapabilityInfoLike | null,
  device: { handheld: boolean },
): { shouldPreferH264: boolean; reason: string } {
  if (!av1Info) return { shouldPreferH264: false, reason: "cannot-ask" };
  if (!av1Info.supported) {
    return { shouldPreferH264: true, reason: "av1-unsupported-at-rate" };
  }
  const av1Ok = av1Info.powerEfficient || (!device.handheld && av1Info.smooth);
  if (av1Ok) return { shouldPreferH264: false, reason: "av1-capable" };
  if (
    h264Info &&
    h264Info.supported &&
    (h264Info.powerEfficient || h264Info.smooth)
  ) {
    return { shouldPreferH264: true, reason: "h264-smoother-at-rate" };
  }
  return {
    shouldPreferH264: false,
    reason: av1Info.smooth ? "handheld-software-av1" : "both-not-smooth",
  };
}

const DECISION_KEY = "veolms.videoCodec";
const OVERRIDE_KEY = "veolms.videoCodecOverride";
const FAILED_LESSONS_KEY = "veolms.av1FailedLessons";
const DECODE_FAILED_LESSONS_KEY = "veolms.av1DecodeFailedLessons";
const DEVICE_OFF_KEY = "veolms.av1Off";
/** Which one-time clean-up this device has had (`migrateVideoCodecStorage`). */
const STORAGE_VERSION_KEY = "veolms.videoCodecStorageVersion";
const STORAGE_VERSION = 1;
/** How long a decision is trusted before it is checked again. */
const DECISION_MAX_AGE_MS = 7 * 24 * 3600 * 1000;
/** The longest a page waits for the browser's answer, all loads together. */
const SETTLE_LIMIT_MS = 250;
/** How long an AV1 failure is remembered. */
const FAILURE_MAX_AGE_MS = 30 * 24 * 3600 * 1000;
/** Lessons failing in AV1 before AV1 is turned off on the device. */
const FAILED_LESSONS_BEFORE_OFF = 2;

let decision: VideoCodecDecision | null = null;
let checking: Promise<VideoCodecDecision> | null = null;
/** Resolves with the choice, before `checking` has its fast-playback part. */
let choosing: Promise<VideoCodecDecision> | null = null;
/** This page's one wait for the choice (`videoCodecSettled`). */
let settling: Promise<unknown> | null = null;

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function readJson<T>(key: string): T | null {
  try {
    const text = storage()?.getItem(key);
    return text ? (JSON.parse(text) as T) : null;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    storage()?.setItem(key, JSON.stringify(value));
  } catch {
    // Private mode or full: kept for this page only.
  }
}

function removeStored(key: string): void {
  try {
    storage()?.removeItem(key);
  } catch {
    // Storage is blocked: there is nothing kept to remove.
  }
}

/** The override set with `?videoCodec=` (or by `setVideoCodecOverride`). */
export function videoCodecOverride(): VideoCodecChoice | null {
  let value: string | null = null;
  try {
    value = globalThis.sessionStorage?.getItem(OVERRIDE_KEY) ?? null;
  } catch {
    // Storage is blocked.
  }
  value ??= readJson<string>(OVERRIDE_KEY);
  return value === "av1" || value === "h264" ? value : null;
}

/** Kept on the device, for every tab. `null` (or "auto") clears it. */
export function setVideoCodecOverride(value: string | null): void {
  try {
    globalThis.sessionStorage?.removeItem(OVERRIDE_KEY);
  } catch {
    // Storage is blocked.
  }
  if (value === "av1" || value === "h264") writeJson(OVERRIDE_KEY, value);
  else removeStored(OVERRIDE_KEY);
}

/** For this tab only: a shared link must not fix the codec for good. */
export function readOverrideFromAddress(): void {
  try {
    const value = new URL(globalThis.location?.href ?? "").searchParams.get(
      "videoCodec",
    );
    if (value === "av1" || value === "h264") {
      globalThis.sessionStorage.setItem(OVERRIDE_KEY, value);
    } else if (value) {
      setVideoCodecOverride(null);
    }
  } catch {
    // No page address (tests, workers), or storage is blocked.
  }
}

/** Whether this is a phone or tablet (software AV1 costs battery there). */
export function isHandheldDevice(
  nav: Partial<Navigator> & {
    userAgentData?: { mobile?: boolean };
  } = globalThis.navigator ?? {},
): boolean {
  if (nav.userAgentData?.mobile === true) return true;
  const ua = nav.userAgent ?? "";
  if (/Android|iPhone|iPad|iPod|Mobile|Silk|Kindle/iu.test(ua)) return true;
  // iPadOS asks for the desktop site and calls itself a Mac.
  return /Macintosh/iu.test(ua) && (nav.maxTouchPoints ?? 0) > 1;
}

/**
 * Whether Shaka decrypts ClearKey lessons in page script here instead of
 * leaving it to the browser: every browser on iPhone and iPad, and Safari
 * on a Mac. AV1 decrypted that way stops with a decode error; H.264 plays.
 * Mirrors `isAppleBrowser_` in shaka-player/lib/device/apple_browser.js.
 *
 * shortcut: goes by the browser alone, so lessons that are not locked play
 * H.264 there too (the licence server is added to Shaka by an extension;
 * no source says it is locked). Upgrade when a source says so, or drop the
 * rule when Shaka decrypts AV1 correctly there.
 */
function decryptsInScript(
  nav: Partial<Navigator> & {
    userAgentData?: { platform?: string };
  } = globalThis.navigator ?? {},
): boolean {
  if (!nav.vendor?.includes("Apple")) return false;
  return (
    /iPhone|iPad|iPod/u.test(nav.userAgent ?? "") ||
    (nav.maxTouchPoints ?? 0) > 1 ||
    nav.userAgentData?.platform?.toLowerCase() === "macos" ||
    !!nav.platform?.toLowerCase().includes("mac")
  );
}

/**
 * The rule, given what `MediaCapabilities.decodingInfo()` answered (exported
 * for tests). Relies on browser decoding capabilities and form-factor rather than
 * privacy-randomized `hardwareConcurrency` / `deviceMemory` values.
 * `info` is null when the browser cannot be asked.
 */
export function decideVideoCodec(
  info: MediaCapabilityInfoLike | null,
  device: { handheld: boolean },
  highRateInfo: MediaCapabilityInfoLike | null = null,
): Omit<VideoCodecDecision, "at"> {
  const highRateSmooth = highRateInfo
    ? Boolean(
        highRateInfo.supported &&
        (highRateInfo.powerEfficient ||
          (!device.handheld && highRateInfo.smooth)),
      )
    : undefined;
  if (!info) return { choice: "h264", reason: "cannot-ask" };
  if (!info.supported) return { choice: "h264", reason: "not-supported" };
  if (!info.powerEfficient) return { choice: "h264", reason: "software-only" };
  return {
    choice: "av1",
    reason: "hardware",
    ...(highRateSmooth !== undefined ? { highRateSmooth } : {}),
  };
}

/**
 * Asks the browser (once per page; again after 7 days) and keeps the answer
 * on the device, so the next page knows it before anything loads.
 */
export function checkVideoCodecSupport(): Promise<VideoCodecDecision> {
  if (checking) return checking;
  const ask = async (configuration: object) => {
    try {
      const mc = globalThis.navigator?.mediaCapabilities;
      return mc?.decodingInfo
        ? await mc.decodingInfo(configuration as MediaDecodingConfiguration)
        : null;
    } catch {
      return null;
    }
  };
  const decide = (
    info: MediaCapabilityInfoLike | null,
    highRateInfo: MediaCapabilityInfoLike | null,
  ): VideoCodecDecision => {
    const decided = {
      ...decideVideoCodec(info, { handheld: isHandheldDevice() }, highRateInfo),
      at: Date.now(),
    };
    // A page that began with an old answer keeps it: its lessons play in that
    // codec. The new one counts from the next page on.
    decision ??= decided;
    writeJson(DECISION_KEY, decided);
    return decided;
  };
  const av1 = ask(AV1_CHECK_CONFIGURATION);
  const highRate = ask(AV1_HIGH_SPEED_CHECK_CONFIGURATION);
  const chosen = av1.then((info) => decide(info, null));
  choosing = chosen;
  checking = chosen.then(async () => decide(await av1, await highRate));
  return checking;
}

function storedDecision(): VideoCodecDecision | null {
  const stored = readJson<VideoCodecDecision>(DECISION_KEY);
  if (
    !stored ||
    (stored.choice !== "av1" && stored.choice !== "h264") ||
    typeof stored.at !== "number" ||
    // AV1 in software, as chosen until 25 Dec 2026.
    stored.reason === "software-computer"
  ) {
    return null;
  }
  return stored;
}

function isFresh(known: VideoCodecDecision): boolean {
  return Date.now() - known.at <= DECISION_MAX_AGE_MS;
}

/** Whether AV1 was turned off on this device after failures (30 days). */
function av1TurnedOff(now = Date.now()): boolean {
  const off = readJson<{ at: number }>(DEVICE_OFF_KEY);
  return !!off && now - off.at < FAILURE_MAX_AGE_MS;
}

function failedLessons(
  now = Date.now(),
  key = FAILED_LESSONS_KEY,
): Record<string, number> {
  const all = readJson<Record<string, number>>(key) ?? {};
  return Object.fromEntries(
    Object.entries(all).filter(([, at]) => now - at < FAILURE_MAX_AGE_MS),
  );
}

/** The device's codec now, without waiting: H.264 until a check answered. */
export function deviceVideoCodec(): VideoCodecDecision {
  const override = videoCodecOverride();
  if (override) return { choice: override, reason: "override", at: 0 };
  if (decryptsInScript()) {
    return { choice: "h264", reason: "script-decryption", at: 0 };
  }
  if (av1TurnedOff()) return { choice: "h264", reason: "av1-failed", at: 0 };
  decision ??= storedDecision();
  if (!decision || !isFresh(decision)) {
    void checkVideoCodecSupport();
  }
  return decision ?? { choice: "h264", reason: "not-checked-yet", at: 0 };
}

/**
 * Resolves once `deviceVideoCodec` has an answer to go by: at once when it
 * has one (an old one is checked again meanwhile), else when the browser has
 * answered, or `SETTLE_LIMIT_MS` after the page first asked: then the page
 * stays with H.264. What is loaded before that is loaded in H.264 and thrown
 * away when the answer is AV1.
 */
export async function videoCodecSettled(): Promise<void> {
  if (deviceVideoCodec().reason !== "not-checked-yet") return;
  settling ??= Promise.race([
    choosing,
    new Promise((resolve) => setTimeout(resolve, SETTLE_LIMIT_MS)),
  ]);
  await settling;
  // No answer in time: this page plays H.264 even when it comes, so nothing
  // loaded by then is thrown away. The answer is stored for the next page.
  decision ??= { choice: "h264", reason: "answer-late", at: Date.now() };
}

/**
 * Video codecs to prefer for a lesson, best first (Shaka's
 * `preferredVideo`): the first one the manifest has is the only one kept.
 * A lesson with no video in them (AV1 only on an H.264 device) plays what
 * it has, if the browser can.
 */
export function preferredVideoCodecs(lessonKey?: string): string[] {
  const { choice, reason } = deviceVideoCodec();
  if (choice !== "av1") return [H264_CODEC_PREFIX];
  if (reason !== "override" && lessonKey && failedLessons()[lessonKey]) {
    return [H264_CODEC_PREFIX];
  }
  return [AV1_CODEC_PREFIX, H264_CODEC_PREFIX];
}

/**
 * A lesson's AV1 failed: it plays H.264 from now on. With `countForDevice`
 * (the browser said it could not decode it), a second lesson failing so
 * turns AV1 off on this device; a picture that only stopped does not, as
 * that can have other causes. Returns whether a reload now changes the
 * codec (false when AV1 was not the device's choice for the lesson).
 */
export function noteAv1Failure(
  lessonKey: string,
  options: { countForDevice?: boolean } = {},
): boolean {
  if (!preferredVideoCodecs(lessonKey).includes(AV1_CODEC_PREFIX)) return false;
  if (videoCodecOverride()) return false;
  const now = Date.now();
  writeJson(FAILED_LESSONS_KEY, { ...failedLessons(now), [lessonKey]: now });
  if (options.countForDevice) {
    const decodeFailures = {
      ...failedLessons(now, DECODE_FAILED_LESSONS_KEY),
      [lessonKey]: now,
    };
    writeJson(DECODE_FAILED_LESSONS_KEY, decodeFailures);
    if (Object.keys(decodeFailures).length >= FAILED_LESSONS_BEFORE_OFF) {
      writeJson(DEVICE_OFF_KEY, { at: now });
    }
  }
  return true;
}

/**
 * Clears, once per device, what earlier versions stored by mistake
 * (exported for tests). A later clean-up raises `STORAGE_VERSION`.
 */
export function migrateVideoCodecStorage(): void {
  if ((readJson<number>(STORAGE_VERSION_KEY) ?? 0) >= STORAGE_VERSION) return;
  // Lessons were marked after a pause that was taken for a slow picture.
  // Decode errors, and AV1 turned off for them, are kept: those were real.
  // A lesson whose AV1 froze without an error was marked the same way, so
  // it is forgotten too: it freezes once more and is then marked again.
  writeJson(
    FAILED_LESSONS_KEY,
    failedLessons(Date.now(), DECODE_FAILED_LESSONS_KEY),
  );
  // Links used to set the override for good; nothing else in the app sets it.
  removeStored(OVERRIDE_KEY);
  // AV1 in software is no longer chosen.
  if (!storedDecision()) removeStored(DECISION_KEY);
  writeJson(STORAGE_VERSION_KEY, STORAGE_VERSION);
}

/** For tests: forget everything kept in memory. */
export function resetVideoCodecChoiceForTests(): void {
  decision = null;
  checking = choosing = settling = null;
}

if (typeof window !== "undefined") migrateVideoCodecStorage();
readOverrideFromAddress();
