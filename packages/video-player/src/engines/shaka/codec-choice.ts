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
 *     (`powerEfficient`), or smoothly in software on a computer (not a
 *     phone or tablet: software decoding there costs battery and heat).
 *   - H.264 everywhere else, and until the check has answered once.
 *   - Opus first, AAC where Opus does not play (Shaka has already dropped
 *     what the browser cannot decode; the order picks among the rest).
 * A lesson whose AV1 fails (a decode error, or a picture that stops) plays
 * H.264 from then on (30 days); a second lesson with a decode error turns
 * AV1 off on this device (30 days).
 *
 * For testing, `?videoCodec=av1` (or `h264`, or `auto` to clear) in the
 * page address sets an override kept on the device.
 *
 * No Shaka here: the CDN warm-up and the early preload read it too.
 */

export type VideoCodecChoice = "av1" | "h264";

export interface VideoCodecDecision {
  choice: VideoCodecChoice;
  /** Why: "hardware", "software-computer", "not-supported", ... */
  reason: string;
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

/** What the device check asks for: the 1080p rendition of a lesson. */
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

const DECISION_KEY = "veolms.videoCodec";
const OVERRIDE_KEY = "veolms.videoCodecOverride";
const FAILED_LESSONS_KEY = "veolms.av1FailedLessons";
const DECODE_FAILED_LESSONS_KEY = "veolms.av1DecodeFailedLessons";
const DEVICE_OFF_KEY = "veolms.av1Off";
/** How long a decision is trusted before it is checked again. */
const DECISION_MAX_AGE_MS = 7 * 24 * 3600 * 1000;
/** How long an AV1 failure is remembered. */
const FAILURE_MAX_AGE_MS = 30 * 24 * 3600 * 1000;
/** Lessons failing in AV1 before AV1 is turned off on the device. */
const FAILED_LESSONS_BEFORE_OFF = 2;

let decision: VideoCodecDecision | null = null;
let checking: Promise<VideoCodecDecision> | null = null;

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

/** The override set with `?videoCodec=` (or by `setVideoCodecOverride`). */
export function videoCodecOverride(): VideoCodecChoice | null {
  const value = readJson<string>(OVERRIDE_KEY);
  return value === "av1" || value === "h264" ? value : null;
}

/** `null` (or "auto") clears it. */
export function setVideoCodecOverride(value: string | null): void {
  if (value === "av1" || value === "h264") writeJson(OVERRIDE_KEY, value);
  else storage()?.removeItem(OVERRIDE_KEY);
}

function readOverrideFromAddress(): void {
  try {
    const value = new URL(globalThis.location?.href ?? "").searchParams.get(
      "videoCodec",
    );
    if (value) setVideoCodecOverride(value === "auto" ? null : value);
  } catch {
    // No page address (tests, workers).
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
 * The rule, given what the browser answered (exported for tests).
 * `info` is null when the browser cannot be asked.
 */
export function decideVideoCodec(
  info: { supported: boolean; smooth: boolean; powerEfficient: boolean } | null,
  device: { handheld: boolean; cores?: number; memoryGB?: number },
): Omit<VideoCodecDecision, "at"> {
  if (!info) return { choice: "h264", reason: "cannot-ask" };
  if (!info.supported) return { choice: "h264", reason: "not-supported" };
  if (info.powerEfficient) return { choice: "av1", reason: "hardware" };
  if (device.handheld) return { choice: "h264", reason: "software-handheld" };
  if (!info.smooth) return { choice: "h264", reason: "software-not-smooth" };
  if ((device.cores ?? 4) < 4 || (device.memoryGB ?? 4) < 4) {
    return { choice: "h264", reason: "software-small-computer" };
  }
  return { choice: "av1", reason: "software-computer" };
}

/**
 * Asks the browser (once per page; again after 7 days) and keeps the answer
 * on the device, so the next page knows it before anything loads.
 */
export function checkVideoCodecSupport(): Promise<VideoCodecDecision> {
  checking ??= (async () => {
    const nav = globalThis.navigator as
      (Navigator & { deviceMemory?: number }) | undefined;
    let info: {
      supported: boolean;
      smooth: boolean;
      powerEfficient: boolean;
    } | null = null;
    try {
      info = nav?.mediaCapabilities?.decodingInfo
        ? await nav.mediaCapabilities.decodingInfo(
            AV1_CHECK_CONFIGURATION as unknown as MediaDecodingConfiguration,
          )
        : null;
    } catch {
      info = null;
    }
    const decided: VideoCodecDecision = {
      ...decideVideoCodec(info, {
        handheld: isHandheldDevice(),
        cores: nav?.hardwareConcurrency,
        memoryGB: nav?.deviceMemory,
      }),
      at: Date.now(),
    };
    decision = decided;
    writeJson(DECISION_KEY, decided);
    return decided;
  })();
  return checking;
}

function storedDecision(): VideoCodecDecision | null {
  const stored = readJson<VideoCodecDecision>(DECISION_KEY);
  if (
    !stored ||
    (stored.choice !== "av1" && stored.choice !== "h264") ||
    typeof stored.at !== "number"
  ) {
    return null;
  }
  return stored;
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
  if (av1TurnedOff()) return { choice: "h264", reason: "av1-failed", at: 0 };
  decision ??= storedDecision();
  if (!decision || Date.now() - decision.at > DECISION_MAX_AGE_MS) {
    void checkVideoCodecSupport();
  }
  return decision ?? { choice: "h264", reason: "not-checked-yet", at: 0 };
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

/** For tests: forget everything kept in memory. */
export function resetVideoCodecChoiceForTests(): void {
  decision = null;
  checking = null;
}

readOverrideFromAddress();
