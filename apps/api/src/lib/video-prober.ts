import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export interface ProbedVideoMetadata {
  durationSeconds: number;
  sizeBytes: number;
  width: number;
  height: number;
  codec?: string;
  fps?: number;
  bitrate?: number;
  /** A picture that moves; the cover of a sound file is none. */
  hasVideo: boolean;
  /** An MP4 or MOV: what is in it is told by its index. */
  isMp4: boolean;
  hasAudio: boolean;
  /** ffprobe read all it wanted, without a complaint. */
  readCleanly: boolean;
  /** Its index says 0 seconds and no pictures. Other parts may say more. */
  saysNoLength: boolean;
}

interface FfprobeStream {
  readonly nb_frames?: string;
  readonly codec_type?: string;
  readonly codec_name?: string;
  readonly width?: number;
  readonly height?: number;
  readonly r_frame_rate?: string;
  readonly avg_frame_rate?: string;
  readonly duration?: string | number;
  readonly bit_rate?: string | number;
  readonly disposition?: { readonly attached_pic?: number };
}

interface FfprobeFormat {
  readonly format_name?: string;
  readonly duration?: string | number;
  readonly size?: string | number;
  readonly bit_rate?: string | number;
}

interface FfprobeOutput {
  readonly streams?: readonly FfprobeStream[];
  readonly format?: FfprobeFormat;
}

function parseFrameRate(rateStr?: string): number | undefined {
  if (!rateStr || rateStr === "0/0") return undefined;
  const parts = rateStr.split("/");
  if (parts.length === 2) {
    const num = Number(parts[0]);
    const den = Number(parts[1]);
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0) {
      return Math.round((num / den) * 100) / 100;
    }
  }
  const parsed = Number(rateStr);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

/** The boxes an MP4 or MOV can begin with. */
const FIRST_BOXES =
  /^(?:ftyp|moov|mdat|free|skip|wide|styp|pnot|uuid|udta|junk|pict|prfl|ediw)$/u;
/** How other kinds of video begin: WebM/MKV, AVI, FLV, MPEG-TS and M2TS. */
const OTHER_KINDS = /^(?:\x1a\x45\xdf\xa3|RIFF|FLV|\x47|[^]{4}\x47)/u;
const MAX_BOXES = 1_000;

/**
 * What an uploaded file is, told from the file itself. ffprobe alone cannot
 * tell: when the connection fails while it reads, it calls a good file
 * damaged, or 0 seconds long. `read` gives the bytes from `start` and throws
 * when it cannot.
 *
 * - `unreadable`: an MP4 whose index (`moov`) is missing or cut off, or no
 *   kind of video at all
 * - `whole`: an MP4 whose index says all there is
 * - `other`: anything else, also an MP4 with more told in later parts
 */
export async function inspectVideoFile(
  size: number,
  read: (start: number, length: number) => Promise<Buffer>,
): Promise<"unreadable" | "whole" | "other"> {
  let at = 0;
  let indexed = false;
  for (let box = 0; box < MAX_BOXES && at < size; box += 1) {
    const wanted = Math.min(16, size - at);
    const head = await read(at, wanted);
    if (head.length !== wanted) return "other";
    const type = head.toString("latin1", 4, 8);
    if (at === 0 && !FIRST_BOXES.test(type)) {
      return OTHER_KINDS.test(head.toString("latin1")) ? "other" : "unreadable";
    }
    if (type === "moof") return "other";
    // A few bytes left over at the end hold no index.
    if (head.length < 8) break;
    let length = head.readUInt32BE(0);
    if (length === 1 && head.length === 16) {
      length = Number(head.readBigUInt64BE(8));
    } else if (length === 0) {
      length = size - at;
    }
    if (length < 8) return "other";
    at += length;
    if (type === "moov") {
      if (at > size) return "unreadable";
      indexed = true;
    }
    if (box === MAX_BOXES - 1) return "other";
  }
  return indexed ? "whole" : "unreadable";
}

/**
 * Executes ffprobe against a presigned S3 URL, HTTP URL, or local path to extract video dimensions,
 * duration, size, and codec metadata.
 */
export async function probeVideoSource(
  videoSourceUrlOrPath: string,
  options: {
    ffprobePath?: string;
    timeoutMs?: number;
    /**
     * Told why a probe failed. The caller owns the log: a service passes its
     * request logger, so the line carries the request it belongs to.
     */
    onWarning?: (message: string) => void;
    /** Told when ffprobe calls the file damaged; it may be the connection. */
    onDamaged?: () => void;
  } = {},
): Promise<ProbedVideoMetadata | null> {
  const ffprobePath =
    options.ffprobePath || process.env["FFPROBE_PATH"] || "ffprobe";
  const timeout = options.timeoutMs ?? 15_000;

  const args = [
    "-v",
    "error",
    "-protocol_whitelist",
    "file,http,https,tcp,tls",
    "-format_whitelist",
    "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,flv,mpegts",
    "-show_entries",
    "format=format_name,duration,size,bit_rate:stream=width,height,codec_name,codec_type,nb_frames,r_frame_rate,avg_frame_rate,duration,bit_rate:stream_disposition=attached_pic",
    "-of",
    "json",
    videoSourceUrlOrPath,
  ];

  try {
    const { stdout, stderr } = await execFileAsync(ffprobePath, args, {
      encoding: "utf-8",
      maxBuffer: 5 * 1024 * 1024,
      timeout,
      shell: false,
    });

    const parsed: FfprobeOutput = JSON.parse(stdout.trim());
    const streams = parsed.streams ?? [];
    const format = parsed.format ?? {};

    const isVideo = (s: FfprobeStream) =>
      s.codec_type === "video" || (Boolean(s.width) && Boolean(s.height));
    const movingVideo = streams.find(
      (s) => isVideo(s) && s.disposition?.attached_pic !== 1,
    );
    const videoStream = movingVideo ?? streams.find(isVideo);

    const width = Number(videoStream?.width ?? 0);
    const height = Number(videoStream?.height ?? 0);
    const streamDuration = Number(videoStream?.duration ?? 0);
    const formatDuration = Number(format.duration ?? 0);
    const resolvedDuration = Math.round(
      Math.max(formatDuration, streamDuration, 0),
    );
    const exactDurations = [format.duration, ...streams.map((s) => s.duration)]
      .filter((value) => value !== undefined)
      .map(Number)
      .filter(Number.isFinite);
    const isMp4 = /\bmp4\b/u.test(format.format_name ?? "");
    const sizeBytes = Number(format.size ?? 0);
    const bitrate = Number(format.bit_rate ?? videoStream?.bit_rate ?? 0);
    const fps =
      parseFrameRate(videoStream?.r_frame_rate) ??
      parseFrameRate(videoStream?.avg_frame_rate);
    const codec = videoStream?.codec_name;

    return {
      durationSeconds: resolvedDuration,
      sizeBytes,
      width,
      height,
      codec: codec || undefined,
      fps: fps || undefined,
      bitrate: bitrate > 0 ? bitrate : undefined,
      hasVideo: movingVideo !== undefined,
      hasAudio: streams.some((s) => s.codec_type === "audio"),
      readCleanly: stderr.trim() === "",
      isMp4,
      saysNoLength:
        isMp4 &&
        exactDurations.length > 0 &&
        Math.max(...exactDurations) === 0 &&
        !streams.some((s) => Number(s.nb_frames) > 0),
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    options.onWarning?.(
      `[video-prober] Failed to probe video metadata: ${message}`,
    );
    const { stderr } = (err ?? {}) as { stderr?: unknown };
    if (
      typeof stderr === "string" &&
      stderr.includes("Invalid data found when processing input")
    ) {
      options.onDamaged?.();
    }
    return null;
  }
}
