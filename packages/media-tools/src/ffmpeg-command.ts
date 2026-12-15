import path from "node:path";
import {
  planRenditions,
  type AudioProfileSnapshot,
  type Hwaccel,
  type PlannedRendition,
  type TranscodingEncoderSettings,
  type VideoProfileSnapshot,
} from "@veolms/contracts/media-processing";
import { toFfmpegPath } from "./fmp4.ts";

/**
 * Pure FFmpeg command builders for the built-in media worker
 * (docs/media-worker-prd.md). They only turn a job snapshot and a probed
 * source into arguments; running them is the worker's job. The API uses
 * the same builders to preview a profile's command.
 */

/** What ffprobe said about a source, as the builders need it. */
export interface SourceProbe {
  width: number;
  height: number;
  fps: number;
  durationSeconds: number;
  hasVideo: boolean;
  hasAudio: boolean;
  interlaced?: boolean;
}

export interface VideoEncodeInput {
  snapshot: VideoProfileSnapshot;
  probe: SourceProbe;
  inputPath: string;
  outputDir: string;
  /** FFmpeg `-threads`; 0 or unset leaves it to FFmpeg. */
  threads?: number;
  /** The hardware encoder to use; unset = the profile's. */
  hwaccel?: Hwaccel;
  /** Honour the profile's extra arguments (MEDIA_WORKER_ALLOW_RAW_ARGS). */
  allowExtraArgs?: boolean;
  /**
   * Added to the audio tracks' folder and group names, so a later FFmpeg run
   * of the same job (`first_ready`) never writes over an earlier run's audio.
   */
  audioNameSuffix?: string;
  /**
   * One pass of a two-pass encode (see `usesTwoPass`): pass 1 only writes the
   * statistics to `logFile`, pass 2 reads them and writes the output.
   */
  pass?: { number: 1 | 2; logFile: string };
}

/**
 * The hardware a video is really encoded with: the GPU H.264 encoders take
 * 8-bit only, so 10-bit H.264 is encoded in software.
 */
export function encodingHwaccel(
  encoder: Pick<TranscodingEncoderSettings, "videoCodec" | "pixelFormat">,
  hwaccel: Hwaccel,
): Hwaccel {
  return encoder.videoCodec === "h264" && encoder.pixelFormat === "yuv420p10le"
    ? "none"
    : hwaccel;
}

/** Two-pass applies to VBR on the software encoders only. */
export function usesTwoPass(
  encoder: Pick<
    TranscodingEncoderSettings,
    "videoCodec" | "pixelFormat" | "rateControl" | "twoPass"
  >,
  hwaccel: Hwaccel,
): boolean {
  return (
    encoder.twoPass &&
    encoder.rateControl === "vbr" &&
    encodingHwaccel(encoder, hwaccel) === "none"
  );
}

/**
 * fMP4 output is CMAF: each quality is a video-only track and the audio is
 * stored once per bitrate, in its own track (`audio-<bitrate>k/`) that the
 * qualities using that bitrate share. TS output keeps audio in every quality.
 */
export interface PlannedAudioTrack {
  bitrateKbps: number;
  /** Folder under the output directory, and the playlist's NAME. */
  name: string;
  /** HLS audio group (FFmpeg writes GROUP-ID="group_<group>"). */
  group: string;
}

/** The shared audio tracks a CMAF run writes for these renditions. */
export function audioTracksFor(
  renditions: readonly Pick<PlannedRendition, "audioBitrateKbps">[],
  suffix = "",
): PlannedAudioTrack[] {
  const bitrates = [
    ...new Set(renditions.map((r) => Math.round(r.audioBitrateKbps))),
  ].sort((a, b) => b - a);
  return bitrates.map((bitrateKbps) => ({
    bitrateKbps,
    name: `audio-${bitrateKbps}k${suffix}`,
    group: `a${bitrateKbps}${suffix.replace(/[^a-z0-9]/giu, "")}`,
  }));
}

export interface AudioEncodeInput {
  snapshot: AudioProfileSnapshot;
  probe: SourceProbe;
  inputPath: string;
  outputDir: string;
  threads?: number;
}

/** Name of the master playlist every plan writes into `outputDir`. */
export const MASTER_PLAYLIST_NAME = "master.m3u8";
/** Name of each rendition's playlist inside its own folder. */
export const RENDITION_PLAYLIST_NAME = "index.m3u8";
/** EBU R128 target used when loudness normalisation is on. */
export const LOUDNORM_FILTER = "loudnorm=I=-16:TP=-1.5:LRA=11";

type VideoCodec = TranscodingEncoderSettings["videoCodec"];

const VIDEO_ENCODERS: Readonly<
  Record<VideoCodec, Readonly<Record<Hwaccel, string>>>
> = {
  h264: {
    none: "libx264",
    nvenc: "h264_nvenc",
    qsv: "h264_qsv",
    vaapi: "h264_vaapi",
  },
  hevc: {
    none: "libx265",
    nvenc: "hevc_nvenc",
    qsv: "hevc_qsv",
    vaapi: "hevc_vaapi",
  },
  av1: {
    none: "libsvtav1",
    nvenc: "av1_nvenc",
    qsv: "av1_qsv",
    vaapi: "av1_vaapi",
  },
};

/** Every encoder the builders may name (the worker reports which it has). */
export const KNOWN_ENCODERS: readonly string[] = [
  ...new Set([
    ...Object.values(VIDEO_ENCODERS).flatMap((byHw) => Object.values(byHw)),
    "aac",
    "libopus",
    "libwebp",
  ]),
];

export function videoEncoderFor(codec: VideoCodec, hwaccel: Hwaccel): string {
  return VIDEO_ENCODERS[codec][hwaccel];
}

type Preset = TranscodingEncoderSettings["preset"];

const SVT_AV1_PRESETS: Readonly<Record<Preset, string>> = {
  ultrafast: "12",
  superfast: "11",
  veryfast: "10",
  faster: "9",
  fast: "8",
  medium: "6",
  slow: "5",
  slower: "4",
  veryslow: "2",
};

const NVENC_PRESETS: Readonly<Record<Preset, string>> = {
  ultrafast: "p1",
  superfast: "p2",
  veryfast: "p3",
  faster: "p3",
  fast: "p4",
  medium: "p5",
  slow: "p6",
  slower: "p7",
  veryslow: "p7",
};

function presetArgs(encoder: string, preset: Preset): string[] {
  if (encoder === "libx264" || encoder === "libx265")
    return ["-preset", preset];
  if (encoder === "libsvtav1") return ["-preset", SVT_AV1_PRESETS[preset]];
  if (encoder.endsWith("_nvenc")) return ["-preset", NVENC_PRESETS[preset]];
  if (encoder.endsWith("_qsv"))
    return [
      "-preset",
      preset === "ultrafast" || preset === "superfast" ? "veryfast" : preset,
    ];
  return [];
}

/** x264 knows every tune we offer; x265 only `animation`; others none. */
function tuneArgs(encoder: string, tune: TranscodingEncoderSettings["tune"]) {
  if (tune === "none") return [];
  if (encoder === "libx264") return ["-tune", tune];
  if (encoder === "libx265" && tune === "animation") return ["-tune", tune];
  return [];
}

/**
 * H.264 levels (frame size in macroblocks, macroblocks per second), smallest
 * first. 4.1 is where most players are safe: up to 1080p at 30 fps.
 */
const H264_LEVELS: readonly (readonly [string, number, number])[] = [
  ["4.1", 8_192, 245_760],
  ["4.2", 8_704, 522_240],
  ["5.1", 36_864, 983_040],
  ["5.2", 36_864, 2_073_600],
  ["6.2", 139_264, 16_711_680],
];

/** The smallest H.264 level (from 4.1) that fits this size and frame rate. */
export function h264LevelFor(width: number, height: number, fps: number) {
  const frameMbs = Math.ceil(width / 16) * Math.ceil(height / 16);
  const rate = frameMbs * Math.max(1, Math.ceil(fps));
  const level = H264_LEVELS.find(
    ([, maxFrame, maxRate]) => frameMbs <= maxFrame && rate <= maxRate,
  );
  return level?.[0] ?? "6.2";
}

function kbps(value: number): string {
  return `${Math.round(value)}k`;
}

/** Keyframe spacing that divides the segment length, so segments align. */
export function keyframeIntervalFor(
  encoder: Pick<
    TranscodingEncoderSettings,
    "keyframeIntervalSeconds" | "segmentSeconds"
  >,
): number {
  const segment = encoder.segmentSeconds;
  const wanted = Math.max(
    1,
    Math.min(encoder.keyframeIntervalSeconds, segment),
  );
  return segment % wanted === 0 ? wanted : segment;
}

function rateControlArgs(
  encoder: string,
  settings: TranscodingEncoderSettings,
  rendition: PlannedRendition,
  index: number,
): string[] {
  const v = `:v:${index}`;
  const bitrate = kbps(rendition.videoBitrateKbps);
  const maxrate = kbps(rendition.maxBitrateKbps);
  const bufsize = kbps(rendition.bufferSizeKbps);
  const software =
    encoder === "libx264" || encoder === "libx265" || encoder === "libsvtav1";
  const isNvenc = encoder.endsWith("_nvenc");

  if (encoder === "libsvtav1" && settings.rateControl !== "capped_crf") {
    // SVT-AV1 accepts -maxrate/-minrate only with CRF, so vbr and cbr get
    // just the target bitrate.
    return [`-b${v}`, bitrate];
  }
  if (settings.rateControl === "cbr") {
    return [
      `-b${v}`,
      bitrate,
      `-minrate${v}`,
      bitrate,
      `-maxrate${v}`,
      bitrate,
      `-bufsize${v}`,
      bufsize,
    ];
  }
  if (settings.rateControl === "capped_crf" && (software || isNvenc)) {
    // CRF (or NVENC's constant quality) with a peak-rate cap. The quality
    // value itself is shared by every rendition (see the global args).
    return [
      ...(isNvenc ? [`-b${v}`, bitrate] : []),
      `-maxrate${v}`,
      maxrate,
      `-bufsize${v}`,
      bufsize,
    ];
  }
  // vbr, and capped_crf on QSV/VAAPI (whose quality modes ignore a cap).
  return [`-b${v}`, bitrate, `-maxrate${v}`, maxrate, `-bufsize${v}`, bufsize];
}

function globalRateControlArgs(
  encoder: string,
  settings: TranscodingEncoderSettings,
): string[] {
  const software =
    encoder === "libx264" || encoder === "libx265" || encoder === "libsvtav1";
  if (encoder.endsWith("_nvenc")) {
    if (settings.rateControl === "cbr") return ["-rc", "cbr"];
    if (settings.rateControl === "capped_crf")
      return ["-rc", "vbr", "-cq", String(settings.crf)];
    return ["-rc", "vbr"];
  }
  if (encoder.endsWith("_vaapi"))
    return ["-rc_mode", settings.rateControl === "cbr" ? "CBR" : "VBR"];
  if (software && settings.rateControl === "capped_crf")
    return ["-crf", String(settings.crf)];
  if (encoder === "libx264" && settings.rateControl === "cbr")
    return ["-x264-params", "nal-hrd=cbr"];
  return [];
}

function hwInputArgs(hwaccel: Hwaccel): string[] {
  if (hwaccel === "vaapi")
    return [
      "-init_hw_device",
      "vaapi=va:/dev/dri/renderD128",
      "-filter_hw_device",
      "va",
    ];
  if (hwaccel === "qsv")
    return ["-init_hw_device", "qsv=qs", "-filter_hw_device", "qs"];
  return [];
}

/**
 * A one-second H.264 test encode of a generated picture with a hardware
 * encoder, to null output. The worker runs it at start: FFmpeg builds list
 * NVENC/QSV/VAAPI encoders whether or not the machine has the hardware, so
 * only a real encode tells whether `MEDIA_WORKER_HWACCEL` works.
 */
export function buildHwaccelTestArgs(
  hwaccel: Exclude<Hwaccel, "none">,
): string[] {
  return [
    "-hide_banner",
    "-nostdin",
    "-loglevel",
    "error",
    ...hwInputArgs(hwaccel),
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=320x240:rate=25:duration=1",
    "-vf",
    pixelFormatFilter(hwaccel, "yuv420p"),
    "-c:v",
    videoEncoderFor("h264", hwaccel),
    "-f",
    "null",
    "-",
  ];
}

/** The pixel-format step at the end of each rendition's filter chain. */
function pixelFormatFilter(
  hwaccel: Hwaccel,
  pixelFormat: TranscodingEncoderSettings["pixelFormat"],
): string {
  const tenBit = pixelFormat === "yuv420p10le";
  if (hwaccel === "vaapi")
    return `format=${tenBit ? "p010le" : "nv12"},hwupload`;
  if (hwaccel === "qsv")
    return `format=${tenBit ? "p010le" : "nv12"},hwupload=extra_hw_frames=64`;
  if (hwaccel === "nvenc") return `format=${tenBit ? "p010le" : "yuv420p"}`;
  return `format=${pixelFormat}`;
}

function commonPrefix(): string[] {
  return [
    "-hide_banner",
    "-nostdin",
    "-y",
    "-loglevel",
    "error",
    "-progress",
    "pipe:1",
    "-nostats",
  ];
}

function inputArgs(inputPath: string): string[] {
  return ["-protocol_whitelist", "file,pipe", "-i", toFfmpegPath(inputPath)];
}

function threadArgs(threads: number | undefined): string[] {
  return threads && threads > 0
    ? ["-threads", String(Math.floor(threads))]
    : [];
}

function hlsMuxerArgs(input: {
  outputDir: string;
  segmentSeconds: number;
  segmentFormat: "fmp4" | "ts";
  varStreamMap: string;
  /** Mark the fMP4 segments as CMAF (brand `cmfc`). */
  cmaf?: boolean;
}): string[] {
  const fmp4 = input.segmentFormat === "fmp4";
  const variantDir = path.join(input.outputDir, "%v");
  return [
    "-f",
    "hls",
    "-hls_time",
    String(input.segmentSeconds),
    "-hls_playlist_type",
    "vod",
    "-hls_flags",
    "independent_segments",
    "-hls_segment_type",
    fmp4 ? "fmp4" : "mpegts",
    ...(fmp4 ? ["-hls_fmp4_init_filename", "init.mp4"] : []),
    ...(fmp4 && input.cmaf ? ["-hls_segment_options", "movflags=+cmaf"] : []),
    "-hls_segment_filename",
    toFfmpegPath(path.join(variantDir, `segment_%05d.${fmp4 ? "m4s" : "ts"}`)),
    "-master_pl_name",
    MASTER_PLAYLIST_NAME,
    "-var_stream_map",
    input.varStreamMap,
    toFfmpegPath(path.join(variantDir, RENDITION_PLAYLIST_NAME)),
  ];
}

function audioChannelArgs(
  channels: "mono" | "stereo" | "source",
  index: number,
): string[] {
  if (channels === "mono") return [`-ac:a:${index}`, "1"];
  if (channels === "stereo") return [`-ac:a:${index}`, "2"];
  return [];
}

/**
 * The audio half of the filter graph: one labelled output per rendition,
 * or null when the source audio can be mapped as it is.
 */
function audioFilter(count: number, normalize: boolean): string | null {
  if (!normalize && count === 1) return null;
  const chain = normalize ? `${LOUDNORM_FILTER},aresample=48000` : "anull";
  if (count === 1) return `[0:a:0]${chain}[aout0]`;
  const labels = Array.from({ length: count }, (_, i) => `[aout${i}]`).join("");
  return `[0:a:0]${chain},asplit=${count}${labels}`;
}

/**
 * Plans a video job: fits the ladder to the source and builds one FFmpeg run
 * that writes an HLS rendition per pending quality (in `<outputDir>/<quality>/`)
 * and `<outputDir>/master.m3u8`.
 */
export function buildVideoEncodePlan(input: VideoEncodeInput): {
  renditions: PlannedRendition[];
  args: string[];
} {
  const renditions = planRenditions({
    ladder: input.snapshot.ladder,
    encoder: input.snapshot.encoder,
    sourceWidth: input.probe.width,
    sourceHeight: input.probe.height,
    sourceFps: input.probe.fps,
  });
  const pending = renditions.filter(
    (rendition) => rendition.status === "pending",
  );
  return {
    renditions,
    args: buildVideoEncodeArgs({ ...input, renditions: pending }),
  };
}

/**
 * The FFmpeg arguments for a chosen subset of renditions (the worker encodes
 * the lowest rung on its own first when `playableWhen` is `first_ready`).
 */
export function buildVideoEncodeArgs(
  input: VideoEncodeInput & { renditions: readonly PlannedRendition[] },
): string[] {
  const settings = input.snapshot.encoder;
  const renditions = input.renditions;
  if (renditions.length === 0) {
    throw new Error("Nothing to encode: no rendition fits this source.");
  }
  const hwaccel = encodingHwaccel(settings, input.hwaccel ?? settings.hwaccel);
  const encoder = videoEncoderFor(settings.videoCodec, hwaccel);
  // HEVC and AV1 are only playable from fMP4 segments in HLS.
  const segmentFormat =
    settings.videoCodec === "h264" ? settings.segmentFormat : "fmp4";
  const audioCodec =
    settings.audioCodec === "opus" && segmentFormat === "fmp4"
      ? "libopus"
      : "aac";
  const pass = usesTwoPass(settings, hwaccel) ? input.pass : undefined;
  // The first pass only measures the picture.
  const hasAudio = input.probe.hasAudio && pass?.number !== 1;
  const count = renditions.length;
  // CMAF: one shared audio track per bitrate; TS: audio in every quality.
  const cmaf = segmentFormat === "fmp4";
  const audioTracks = cmaf
    ? audioTracksFor(renditions, input.audioNameSuffix)
    : [];
  const audioOutputs = cmaf ? audioTracks.length : count;
  const keyframeSeconds = keyframeIntervalFor(settings);

  // Video filter graph: optional deinterlace, then one chain per rendition.
  const deinterlace =
    settings.deinterlace === "auto" && input.probe.interlaced
      ? "yadif=deint=interlaced"
      : null;
  const graph: string[] = [];
  const splitInputs = renditions.map((_, i) => `[vsrc${i}]`).join("");
  graph.push(
    count === 1
      ? `[0:v:0]${deinterlace ?? "null"}[vsrc0]`
      : `[0:v:0]${deinterlace ? `${deinterlace},` : ""}split=${count}${splitInputs}`,
  );
  renditions.forEach((rendition, i) => {
    const steps: string[] = [];
    if (rendition.fps > 0 && rendition.fps < input.probe.fps - 0.01) {
      steps.push(`fps=${rendition.fps}`);
    }
    steps.push(`scale=${rendition.width}:${rendition.height}:flags=bicubic`);
    steps.push("setsar=1");
    steps.push(pixelFormatFilter(hwaccel, settings.pixelFormat));
    graph.push(`[vsrc${i}]${steps.join(",")}[vout${i}]`);
  });
  const audioGraph = hasAudio
    ? audioFilter(audioOutputs, settings.loudnessNormalize)
    : null;
  if (audioGraph) graph.push(audioGraph);

  const args: string[] = [
    ...commonPrefix(),
    ...hwInputArgs(hwaccel),
    ...inputArgs(input.inputPath),
    ...threadArgs(input.threads),
    "-filter_complex",
    graph.join(";"),
  ];

  renditions.forEach((_, i) => args.push("-map", `[vout${i}]`));
  if (hasAudio) {
    for (let i = 0; i < audioOutputs; i++) {
      args.push("-map", audioGraph ? `[aout${i}]` : "0:a:0");
    }
  }

  args.push(
    "-c:v",
    encoder,
    ...presetArgs(encoder, settings.preset),
    ...tuneArgs(encoder, settings.tune),
    ...globalRateControlArgs(encoder, settings),
  );
  if (encoder === "libx264") {
    args.push(
      "-profile:v",
      settings.pixelFormat === "yuv420p10le" ? "high10" : "high",
      "-sc_threshold",
      "0",
    );
  }
  if (encoder === "libx265") args.push("-x265-params", "scenecut=0:open-gop=0");
  if (encoder.endsWith("_nvenc")) args.push("-forced-idr", "1");
  if (settings.videoCodec === "hevc") args.push("-tag:v", "hvc1");
  args.push("-force_key_frames", `expr:gte(t,n_forced*${keyframeSeconds})`);

  renditions.forEach((rendition, i) => {
    const gop = String(
      Math.max(1, Math.round(rendition.fps * keyframeSeconds)),
    );
    args.push(
      ...rateControlArgs(encoder, settings, rendition, i),
      `-g:v:${i}`,
      gop,
      `-keyint_min:v:${i}`,
      gop,
    );
    if (encoder === "libx264") {
      args.push(
        `-level:v:${i}`,
        h264LevelFor(rendition.width, rendition.height, rendition.fps),
      );
    }
  });

  if (hasAudio) {
    args.push("-c:a", audioCodec, "-ar", "48000");
    const bitrates = cmaf
      ? audioTracks.map((track) => track.bitrateKbps)
      : renditions.map((rendition) => rendition.audioBitrateKbps);
    bitrates.forEach((bitrate, i) => {
      args.push(
        `-b:a:${i}`,
        kbps(bitrate),
        ...audioChannelArgs(settings.audioChannels, i),
      );
    });
  }

  if (input.allowExtraArgs && input.snapshot.extraArgs.length > 0) {
    args.push(...input.snapshot.extraArgs);
  }

  if (pass) {
    args.push(
      "-pass",
      String(pass.number),
      "-passlogfile",
      toFfmpegPath(pass.logFile),
    );
    if (pass.number === 1) return [...args, "-f", "null", "-"];
  }

  const groupOf = (bitrate: number) =>
    audioTracks.find((track) => track.bitrateKbps === Math.round(bitrate))
      ?.group;
  const varStreamMap = [
    ...(cmaf && hasAudio
      ? audioTracks.map(
          (track, i) =>
            `a:${i},agroup:${track.group},default:yes,name:${track.name}`,
        )
      : []),
    ...renditions.map((rendition, i) => {
      if (!hasAudio) return `v:${i},name:${rendition.quality}`;
      return cmaf
        ? `v:${i},agroup:${groupOf(rendition.audioBitrateKbps)},name:${rendition.quality}`
        : `v:${i},a:${i},name:${rendition.quality}`;
    }),
  ].join(" ");
  args.push(
    ...hlsMuxerArgs({
      outputDir: input.outputDir,
      segmentSeconds: settings.segmentSeconds,
      segmentFormat,
      varStreamMap,
      cmaf,
    }),
  );
  return args;
}

/** Folder (and variant name) of an audio rendition: `64k`, `128k`. */
export function audioRenditionName(bitrateKbps: number): string {
  return `${Math.round(bitrateKbps)}k`;
}

/**
 * Audio lessons: one AAC or Opus fMP4 HLS rendition per bitrate (in
 * `<outputDir>/<bitrate>k/`) and `<outputDir>/master.m3u8`.
 */
export function buildAudioEncodePlan(input: AudioEncodeInput): {
  args: string[];
} {
  const snapshot = input.snapshot;
  const bitrates = [...new Set(snapshot.bitratesKbps)].sort((a, b) => b - a);
  if (!input.probe.hasAudio) {
    throw new Error("The source has no audio stream.");
  }
  const count = bitrates.length;
  const audioGraph = audioFilter(count, snapshot.normalize);
  const args: string[] = [
    ...commonPrefix(),
    ...inputArgs(input.inputPath),
    ...threadArgs(input.threads),
  ];
  if (audioGraph) args.push("-filter_complex", audioGraph);
  bitrates.forEach((_, i) =>
    args.push("-map", audioGraph ? `[aout${i}]` : "0:a:0"),
  );
  // Opus runs at 48 kHz only.
  if (snapshot.codec === "opus") args.push("-c:a", "libopus", "-ar", "48000");
  else args.push("-c:a", "aac");
  bitrates.forEach((bitrate, i) => {
    args.push(
      `-b:a:${i}`,
      kbps(bitrate),
      ...audioChannelArgs(snapshot.channels, i),
    );
  });
  args.push(
    ...hlsMuxerArgs({
      outputDir: input.outputDir,
      segmentSeconds: snapshot.segmentSeconds,
      segmentFormat: "fmp4",
      varStreamMap: bitrates
        .map((bitrate, i) => `a:${i},name:${audioRenditionName(bitrate)}`)
        .join(" "),
    }),
  );
  return { args };
}

/** Seek-preview sheets: a grid of small pictures, `columns` x `rows` each. */
export const STORYBOARD_GRID = { columns: 10, rows: 10, width: 160 } as const;
export const STORYBOARD_SHEET_PATTERN = "sheet_%03d.jpg";

/** The size of one preview picture: the source's shape, 160 wide. */
export function storyboardFrameSize(
  probe: Pick<SourceProbe, "width" | "height">,
): { width: number; height: number } {
  const width = STORYBOARD_GRID.width;
  const height = Math.max(
    2,
    Math.round((width * probe.height) / probe.width / 2) * 2,
  );
  return { width, height };
}

/** One picture every `intervalSeconds`, tiled into sheets in `outputDir`. */
export function buildStoryboardArgs(input: {
  probe: SourceProbe;
  inputPath: string;
  outputDir: string;
  intervalSeconds: number;
  threads?: number;
}): string[] {
  const { width, height } = storyboardFrameSize(input.probe);
  const { columns, rows } = STORYBOARD_GRID;
  return [
    ...commonPrefix(),
    ...inputArgs(input.inputPath),
    ...threadArgs(input.threads),
    "-an",
    "-vf",
    `fps=1/${input.intervalSeconds}:round=up,scale=${width}:${height},tile=${columns}x${rows}`,
    "-q:v",
    "5",
    toFfmpegPath(path.join(input.outputDir, STORYBOARD_SHEET_PATTERN)),
  ];
}
