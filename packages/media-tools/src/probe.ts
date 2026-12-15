import fs from "node:fs";
import path from "node:path";
import type { SourceProbe } from "./ffmpeg-command.ts";
import { findBinaryOnPath } from "./binaries.ts";
import { runProcess, METADATA_PROCESS_TIMEOUT_MS } from "./process.ts";
import { toFfmpegPath } from "./fmp4.ts";

interface FfprobeStream {
  codec_type?: string;
  width?: number;
  height?: number;
  sample_aspect_ratio?: string;
  avg_frame_rate?: string;
  r_frame_rate?: string;
  field_order?: string;
  duration?: string;
  tags?: Record<string, string>;
  side_data_list?: Array<{ rotation?: number | string }>;
}

interface FfprobeOutput {
  streams?: FfprobeStream[];
  format?: { duration?: string };
}

function parseRate(value: string | undefined): number {
  if (!value) return 0;
  const [num, den] = value.split("/");
  const numerator = Number(num);
  const denominator = den === undefined ? 1 : Number(den);
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator)) return 0;
  if (denominator === 0) return 0;
  return numerator / denominator;
}

/**
 * How much wider than tall one stored pixel is (HDV 1440x1080 is 4:3).
 * Square (1) when ffprobe leaves it out or says it is unknown ("0:1", "N/A").
 */
function pixelAspectOf(stream: FfprobeStream): number {
  const [num, den] = (stream.sample_aspect_ratio ?? "").split(":");
  const ratio = Number(num) / Number(den);
  return Number.isFinite(ratio) && ratio > 0 ? ratio : 1;
}

function rotationOf(stream: FfprobeStream): number {
  const fromSide = stream.side_data_list?.find(
    (item) => item.rotation !== undefined,
  )?.rotation;
  const raw = fromSide ?? stream.tags?.rotate;
  const value = Number(raw ?? 0);
  return Number.isFinite(value) ? value : 0;
}

/**
 * Turns `ffprobe -show_streams -show_format -of json` output into a
 * SourceProbe. Width/height are as displayed, in square pixels: non-square
 * pixels stretch the width, and a 90° rotated phone clip reports its portrait
 * size, as FFmpeg auto-rotates when encoding.
 */
export function parseFfprobeOutput(json: unknown): SourceProbe {
  const data = (json ?? {}) as FfprobeOutput;
  const streams = data.streams ?? [];
  // Cover art is a video stream with no frame rate: skip it.
  const video = streams.find(
    (stream) =>
      stream.codec_type === "video" &&
      (stream.width ?? 0) > 0 &&
      parseRate(stream.avg_frame_rate || stream.r_frame_rate) > 0,
  );
  const audio = streams.find((stream) => stream.codec_type === "audio");
  const durationSeconds = Math.max(
    0,
    Number(data.format?.duration ?? video?.duration ?? audio?.duration ?? 0) ||
      0,
  );
  if (!video) {
    return {
      width: 0,
      height: 0,
      fps: 0,
      durationSeconds,
      hasVideo: false,
      hasAudio: Boolean(audio),
      interlaced: false,
    };
  }
  const rotated = Math.abs(rotationOf(video)) % 180 === 90;
  // The aspect ratio belongs to the stored axes, so apply it before rotating.
  const width = Math.round((video.width ?? 0) * pixelAspectOf(video));
  const height = video.height ?? 0;
  const avg = parseRate(video.avg_frame_rate);
  const fps = avg > 0 && avg <= 240 ? avg : parseRate(video.r_frame_rate);
  const fieldOrder = video.field_order ?? "progressive";
  return {
    width: rotated ? height : width,
    height: rotated ? width : height,
    fps: Math.round(Math.min(Math.max(fps, 1), 240) * 1000) / 1000,
    durationSeconds,
    hasVideo: true,
    hasAudio: Boolean(audio),
    interlaced: fieldOrder !== "progressive" && fieldOrder !== "unknown",
  };
}

/** ffprobe next to the given ffmpeg, else from PATH. */
export async function resolveFfprobeBinary(
  ffmpegPath: string,
): Promise<string | null> {
  const ext = process.platform === "win32" ? ".exe" : "";
  const sibling = path.join(path.dirname(ffmpegPath), `ffprobe${ext}`);
  if (fs.existsSync(sibling)) return sibling;
  return findBinaryOnPath("ffprobe");
}

/** Probes a local file. Throws when ffprobe fails or prints no JSON. */
export async function probeSource(
  ffprobePath: string,
  filePath: string,
  options: { signal?: AbortSignal } = {},
): Promise<SourceProbe> {
  const result = await runProcess(
    ffprobePath,
    [
      "-v",
      "error",
      "-protocol_whitelist",
      "file,pipe",
      "-show_streams",
      "-show_format",
      "-of",
      "json",
      toFfmpegPath(filePath),
    ],
    { timeoutMs: METADATA_PROCESS_TIMEOUT_MS, signal: options.signal },
  );
  if (result.code !== 0) {
    throw new Error(
      `ffprobe failed: ${result.stderr.trim().slice(-500) || `exit ${result.code}`}`,
    );
  }
  return parseFfprobeOutput(JSON.parse(result.stdout));
}
