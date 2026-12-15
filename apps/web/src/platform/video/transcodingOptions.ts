import {
  ENCODER_PRESETS,
  ENCODER_TUNES,
  HWACCELS,
  RATE_CONTROLS,
  VIDEO_CODECS,
  type Hwaccel,
  type MediaWorker,
  type TranscodingEncoderSettings,
  type TranscodingProfile,
} from "@veolms/contracts";
import type { ThemedSelectOption } from "../../ThemedSelect";

/** The choices of each typed encoder option, with words for staff. */

type Option<Value extends string = string> = ThemedSelectOption<Value>;

const CODEC_LABELS: Record<TranscodingEncoderSettings["videoCodec"], string> = {
  h264: "H.264 (plays everywhere)",
  hevc: "HEVC / H.265",
  av1: "AV1",
};
export const CODEC_OPTIONS: readonly Option<
  TranscodingEncoderSettings["videoCodec"]
>[] = VIDEO_CODECS.map((codec) => [codec, CODEC_LABELS[codec]]);

/** Why HEVC and AV1 are not the default: not every learner's device plays them. */
export const CODEC_SUPPORT_WARNING: Partial<
  Record<TranscodingEncoderSettings["videoCodec"], string>
> = {
  hevc: "HEVC does not play in Chrome or Firefox on many computers and older Android phones. Learners there may not be able to watch.",
  av1: "AV1 needs a recent browser and device; older iPhones, Macs and many TVs cannot play it. Encoding is also much slower.",
};

const RATE_CONTROL_LABELS: Record<
  TranscodingEncoderSettings["rateControl"],
  [string, string]
> = {
  capped_crf: ["Capped CRF", "Constant quality, capped at each rung's peak"],
  vbr: ["VBR", "Variable bitrate around each rung's target"],
  cbr: ["CBR", "Constant bitrate"],
};
export const RATE_CONTROL_OPTIONS: readonly Option<
  TranscodingEncoderSettings["rateControl"]
>[] = RATE_CONTROLS.map((value) => [
  value,
  RATE_CONTROL_LABELS[value][0],
  { subtitle: RATE_CONTROL_LABELS[value][1] },
]);

export const PRESET_OPTIONS: readonly Option<
  TranscodingEncoderSettings["preset"]
>[] = ENCODER_PRESETS.map((preset) => [preset, preset]);

const TUNE_LABELS: Record<TranscodingEncoderSettings["tune"], string> = {
  none: "None",
  film: "Film (camera)",
  animation: "Animation",
  stillimage: "Still image (slides)",
};
export const TUNE_OPTIONS: readonly Option<
  TranscodingEncoderSettings["tune"]
>[] = ENCODER_TUNES.map((tune) => [tune, TUNE_LABELS[tune]]);

/** fpsCap is a number or null; the picker works in strings. */
export const FPS_CAP_OPTIONS: readonly Option[] = [
  ["source", "Same as the source"],
  ["10", "10 fps"],
  ["15", "15 fps"],
  ["24", "24 fps"],
  ["25", "25 fps"],
  ["30", "30 fps"],
  ["60", "60 fps"],
];
export const fpsCapFromOption = (
  value: string,
): TranscodingEncoderSettings["fpsCap"] =>
  value === "source"
    ? null
    : (Number(value) as Exclude<TranscodingEncoderSettings["fpsCap"], null>);

export const SEGMENT_SECONDS_OPTIONS: readonly Option[] = [
  ["2", "2 seconds"],
  ["4", "4 seconds"],
  ["6", "6 seconds"],
];

export const SEGMENT_FORMAT_OPTIONS: readonly Option<
  TranscodingEncoderSettings["segmentFormat"]
>[] = [
  ["fmp4", "fMP4 (CMAF)"],
  ["ts", "MPEG-TS"],
];

export const PIXEL_FORMAT_OPTIONS: readonly Option<
  TranscodingEncoderSettings["pixelFormat"]
>[] = [
  ["yuv420p", "yuv420p (8-bit)"],
  ["yuv420p10le", "yuv420p10le (10-bit)"],
];

export const AUDIO_CODEC_OPTIONS: readonly Option<
  TranscodingEncoderSettings["audioCodec"]
>[] = [
  ["aac", "AAC"],
  ["opus", "Opus"],
];

export const AUDIO_CHANNEL_OPTIONS: readonly Option<
  TranscodingEncoderSettings["audioChannels"]
>[] = [
  ["mono", "Mono"],
  ["stereo", "Stereo"],
  ["source", "Same as the source"],
];

export const DEINTERLACE_OPTIONS: readonly Option<
  TranscodingEncoderSettings["deinterlace"]
>[] = [
  ["auto", "When the source is interlaced"],
  ["off", "Off"],
];

const HWACCEL_LABELS: Record<Hwaccel, string> = {
  none: "None (CPU)",
  nvenc: "NVIDIA NVENC",
  qsv: "Intel Quick Sync",
  vaapi: "VA-API",
};
export const hwaccelLabel = (value: Hwaccel) => HWACCEL_LABELS[value];

/**
 * Hardware encoders an online worker reports, so a profile never asks for
 * one no worker has. The profile's own value stays listed, so it shows.
 */
export function hwaccelOptions(
  workers: readonly MediaWorker[] | undefined,
  current: Hwaccel,
): { options: Option<Hwaccel>[]; reported: Hwaccel[] } {
  const reported = HWACCELS.filter(
    (value) =>
      value !== "none" &&
      (workers ?? []).some(
        (worker) => worker.online && worker.hwaccel.includes(value),
      ),
  );
  const offered = HWACCELS.filter(
    (value) =>
      value === "none" || value === current || reported.includes(value),
  );
  return {
    reported,
    options: offered.map((value) => [
      value,
      HWACCEL_LABELS[value],
      value !== "none" && !reported.includes(value)
        ? { subtitle: "No online worker reports it" }
        : undefined,
    ]),
  };
}

/** "1080p · 720p · 360p": the qualities a profile makes. */
export const enabledQualities = (profile: Pick<TranscodingProfile, "ladder">) =>
  profile.ladder
    .filter((rung) => rung.enabled)
    .map((rung) => rung.quality)
    .join(" · ");

/** A short line about the encoder: "H.264 · 30 fps · veryfast". */
export function encoderSummary(encoder: TranscodingEncoderSettings): string {
  return [
    encoder.videoCodec === "h264"
      ? "H.264"
      : encoder.videoCodec === "hevc"
        ? "HEVC"
        : "AV1",
    encoder.fpsCap === null ? "source fps" : `${encoder.fpsCap} fps`,
    encoder.preset,
    encoder.hwaccel === "none" ? null : HWACCEL_LABELS[encoder.hwaccel],
  ]
    .filter(Boolean)
    .join(" · ");
}
