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
  hasAudio: boolean;
  /** ffprobe read all it wanted, without a complaint. */
  readCleanly: boolean;
  /**
   * As the index of an MP4 or MOV states it; null without one. Of other kinds
   * ffprobe may only look for it at the end, and say 0 when it cannot.
   */
  exactDurationSeconds: number | null;
}

interface FfprobeStream {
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
 * Whether a file can certainly not be read, told from the file itself: an MP4
 * whose index (`moov`) is missing or cut off, or no kind of video at all.
 * ffprobe alone cannot tell: it calls a good file damaged when the connection
 * fails while it looks for the index. `read` gives the bytes from `start` and
 * throws when it cannot; false whenever it is not certain.
 */
export async function isCertainlyUnreadable(
  size: number,
  read: (start: number, length: number) => Promise<Buffer>,
): Promise<boolean> {
  let at = 0;
  for (let box = 0; box < MAX_BOXES; box += 1) {
    if (at >= size) return true;
    const wanted = Math.min(16, size - at);
    const head = await read(at, wanted);
    if (head.length !== wanted) return false;
    const type = head.toString("latin1", 4, 8);
    if (at === 0 && !FIRST_BOXES.test(type)) {
      return !OTHER_KINDS.test(head.toString("latin1"));
    }
    // A few bytes left over at the end hold no index.
    if (head.length < 8) return true;
    let length = head.readUInt32BE(0);
    if (length === 1 && head.length === 16) {
      length = Number(head.readBigUInt64BE(8));
    } else if (length === 0) {
      length = size - at;
    }
    if (type === "moov") return at + length > size;
    if (length < 8) return false;
    at += length;
  }
  return false;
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
    "format=format_name,duration,size,bit_rate:stream=width,height,codec_name,codec_type,r_frame_rate,avg_frame_rate,duration,bit_rate:stream_disposition=attached_pic",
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
      exactDurationSeconds:
        exactDurations.length && /\bmp4\b/u.test(format.format_name ?? "")
          ? Math.max(...exactDurations)
          : null,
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
