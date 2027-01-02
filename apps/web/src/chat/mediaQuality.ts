/**
 * How photos, videos and audio files are sent: "Standard" (smaller, the
 * default, like WhatsApp's standard quality) or "HD".
 *
 * - Photos are always re-drawn (which also drops their EXIF location):
 *   Standard at most 1600 px as WebP 0.75 (a 12 MP phone photo comes out
 *   around 100–250 KB, as on WhatsApp), HD at most 4096 px as WebP 0.9.
 * - Videos in Standard become 720p H.264 (about 1.8 Mbit/s) with AAC sound;
 *   in HD they go as they are, unless their picture isn't H.264 (an
 *   iPhone's HEVC): such a video is always written again, so it plays on
 *   every device (videoFormat.ts).
 * - Audio files in Standard become 96 kbit/s AAC; voice messages and files
 *   already that small go as they are, and HD sends them unchanged.
 *
 * All of it happens in the sender's browser (WebCodecs, through Mediabunny,
 * loaded only when needed). A browser that cannot encode, or a result that
 * is not clearly smaller, sends the original.
 */
import { CHAT_UPLOAD_LEARNER_MAX_BYTES } from "@veolms/contracts";

import type { OutgoingFile } from "../services/chat/chat.outbox";
import { playsEverywhere, soundPlaysEverywhere } from "./videoFormat";

export type SendQuality = "standard" | "hd";

export const PHOTO_QUALITY = {
  standard: { edge: 1600, webp: 0.75, jpeg: 0.78 },
  hd: { edge: 4096, webp: 0.9, jpeg: 0.92 },
} as const;

/** Standard video: the short side, and the bitrates (bit/s). */
const VIDEO_SHORT_EDGE = 720;
const VIDEO_BITRATE = 1_800_000;
const VIDEO_AUDIO_BITRATE = 96_000;
/**
 * HD video that has to be written again (its picture isn't H.264): at most
 * 1080p, at a bitrate near the original's within these bounds.
 */
const HD_VIDEO_SHORT_EDGE = 1080;
const HD_VIDEO_BITRATE_MIN = 2_500_000;
const HD_VIDEO_BITRATE_MAX = 5_000_000;
const HD_AUDIO_BITRATE = 160_000;
/** The highest frame rate of a video written again from another format. */
const MAX_FRAME_RATE = 30;
/** Audio files above this (bit/s) are made smaller in Standard. */
const AUDIO_BITRATE = 96_000;
/** A result must save at least this share of the original to be used. */
const WORTH_IT = 0.85;

const QUALITY_KEY = "veolms.chat.sendQuality";

/** The quality last chosen on this device (Standard until changed). */
export function savedSendQuality(): SendQuality {
  try {
    return localStorage.getItem(QUALITY_KEY) === "hd" ? "hd" : "standard";
  } catch {
    return "standard";
  }
}

export function saveSendQuality(quality: SendQuality) {
  try {
    localStorage.setItem(QUALITY_KEY, quality);
  } catch {
    // Private mode: the choice lasts for this message only.
  }
}

/** Whether a picked file has a Standard/HD choice at all. */
export function hasQualityChoice(
  file: Pick<OutgoingFile, "kind" | "mimeType">,
) {
  if (file.kind === "image") return file.mimeType !== "image/gif";
  return file.kind === "video" || file.kind === "audio";
}

type Prepared = Pick<
  OutgoingFile,
  "file" | "mimeType" | "name" | "width" | "height" | "durationMs"
>;

function renamed(name: string, extension: string) {
  return name.replace(/\.[^.]+$/, "") + extension;
}

/**
 * The photo, decoded and ready to draw. Its address is kept until it is
 * drawn: Android Chrome may decode a picture only when it is first drawn,
 * and with the address already gone it drew nothing (photos sent as blank
 * 5 KB pictures, 21 Nov 2026).
 */
async function loadImage(
  file: Blob,
): Promise<{ image: HTMLImageElement; release: () => void }> {
  const url = URL.createObjectURL(file);
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
  } catch {
    URL.revokeObjectURL(url);
    throw new Error("This photo could not be read.");
  }
  return { image, release: () => URL.revokeObjectURL(url) };
}

/**
 * True when a drawn canvas holds one flat colour (nothing was drawn). It
 * is looked at small, 16 × 16, across which any real photo varies.
 */
function looksBlank(canvas: HTMLCanvasElement): boolean {
  const probe = document.createElement("canvas");
  probe.width = 16;
  probe.height = 16;
  const context = probe.getContext("2d", { willReadFrequently: true });
  if (!context) return false;
  context.drawImage(canvas, 0, 0, 16, 16);
  const { data } = context.getImageData(0, 0, 16, 16);
  for (let i = 4; i < data.length; i += 1) {
    if (Math.abs(data[i]! - data[i % 4]!) > 6) return false;
  }
  return true;
}

const EXTENSIONS: Record<string, string> = {
  "image/webp": ".webp",
  "image/png": ".png",
};

/** Whether any pixel is see-through, read a strip at a time. */
function isSeeThrough(canvas: HTMLCanvasElement): boolean {
  const context = canvas.getContext("2d")!;
  const rows = 256;
  for (let top = 0; top < canvas.height; top += rows) {
    const { data } = context.getImageData(
      0,
      top,
      canvas.width,
      Math.min(rows, canvas.height - top),
    );
    for (let i = 3; i < data.length; i += 4) {
      if (data[i]! < 250) return true;
    }
  }
  return false;
}

function canvasBlob(canvas: HTMLCanvasElement, type: string, quality: number) {
  return new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, type, quality),
  );
}

/** A photo re-drawn at the chosen size (WebP where possible, else JPEG). */
export async function encodePhoto(
  file: Blob,
  name: string,
  quality: SendQuality,
): Promise<Prepared> {
  const settings = PHOTO_QUALITY[quality];
  const { image, release } = await loadImage(file);
  const scale = Math.min(
    1,
    settings.edge / Math.max(image.naturalWidth, image.naturalHeight),
  );
  const width = Math.max(1, Math.round(image.naturalWidth * scale));
  const height = Math.max(1, Math.round(image.naturalHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d")!;
  context.imageSmoothingQuality = "high";
  try {
    context.drawImage(image, 0, 0, width, height);
  } finally {
    release();
  }
  // Never a blank picture in place of the photo: the original is sent
  // instead (the caller sends it when this throws).
  if (looksBlank(canvas)) throw new Error("The photo came out blank.");
  let blob = await canvasBlob(canvas, "image/webp", settings.webp);
  let mimeType = "image/webp";
  if (!blob || blob.type !== "image/webp") {
    // JPEG has no transparency (it would come out black): such a picture
    // stays PNG.
    mimeType =
      file.type !== "image/jpeg" && isSeeThrough(canvas)
        ? "image/png"
        : "image/jpeg";
    blob = await canvasBlob(canvas, mimeType, settings.jpeg);
  }
  if (!blob) throw new Error("This photo could not be prepared.");
  return {
    file: blob,
    mimeType,
    width,
    height,
    name: renamed(name, EXTENSIONS[mimeType] ?? ".jpg"),
  };
}

/** The video boxes every device opens; a MOV or MKV goes into an MP4. */
const OPENS_EVERYWHERE = /^video\/(mp4|webm)$/;

/**
 * The video as it will be sent, or null to send the original.
 *
 * - A video whose picture isn't H.264 (an iPhone's HEVC, a VP9 or AV1
 *   file) is always written again as H.264, whatever the quality: most
 *   PCs and many phones can't show it (videoFormat.ts). Standard makes it
 *   720p as below; HD at most 1080p, at a bitrate near the original's.
 * - An H.264 video in Standard becomes a 720p copy when that is clearly
 *   smaller; in HD it goes as it is.
 *
 * A MOV or MKV that would go as it is is put into an MP4 (rewrapAsMp4),
 * unless it is over REWRAP_MAX_BYTES.
 *
 * A browser that can't read or write the picture sends the original (its
 * receivers then see what their own device can do with it).
 */
export async function prepareVideo(
  file: Blob,
  name: string,
  quality: SendQuality,
  onProgress: (fraction: number) => void,
): Promise<Prepared | null> {
  const written = await rewriteVideo(file, name, quality, onProgress);
  if (written || OPENS_EVERYWHERE.test(file.type)) return written;
  return rewrapAsMp4(file, name, onProgress);
}

/**
 * The largest file put into an MP4 here. The copy is built whole in memory,
 * and a staff file can be of any size: a phone or a small laptop closes the
 * page for that, and the message, still waiting, would try again on every
 * open. A larger file goes as it is, straight from the disk.
 */
const REWRAP_MAX_BYTES = CHAT_UPLOAD_LEARNER_MAX_BYTES;

/**
 * The same H.264 picture and its sound in an MP4, copied without being
 * encoded again, so it is quick and loses nothing: some devices can't open a
 * MOV or an MKV at all. Null when something in it can't come along.
 */
async function rewrapAsMp4(
  file: Blob,
  name: string,
  onProgress: (fraction: number) => void,
): Promise<Prepared | null> {
  if (file.size > REWRAP_MAX_BYTES) return null;
  const mb = await import("mediabunny");
  const input = new mb.Input({
    formats: mb.ALL_FORMATS,
    source: new mb.BlobSource(file),
  });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !playsEverywhere(track)) return null;
    const output = new mb.Output({
      format: new mb.Mp4OutputFormat({ fastStart: "in-memory" }),
      target: new mb.BufferTarget(),
    });
    const conversion = await mb.Conversion.init({
      input,
      output,
      showWarnings: false,
    });
    const lost = conversion.discardedTracks.some(
      ({ track }) => track.isVideoTrack() || track.isAudioTrack(),
    );
    if (!conversion.isValid || lost) return null;
    conversion.onProgress = (fraction) => onProgress(fraction);
    await conversion.execute();
    const buffer = output.target.buffer;
    if (!buffer) return null;
    return {
      file: new Blob([buffer], { type: "video/mp4" }),
      mimeType: "video/mp4",
      name: renamed(name, ".mp4"),
      width: track.displayWidth,
      height: track.displayHeight,
      durationMs: Math.round((await input.computeDuration()) * 1000),
    };
  } catch {
    return null;
  } finally {
    input.dispose();
  }
}

/** A video written again (smaller, or as H.264), or null when it isn't. */
async function rewriteVideo(
  file: Blob,
  name: string,
  quality: SendQuality,
  onProgress: (fraction: number) => void,
): Promise<Prepared | null> {
  const mb = await import("mediabunny");
  const input = new mb.Input({
    formats: mb.ALL_FORMATS,
    source: new mb.BlobSource(file),
  });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) return null;
    const convert = !playsEverywhere(track);
    if (!convert && quality === "hd") return null;
    if (
      typeof VideoEncoder === "undefined" ||
      !(await track.canDecode()) ||
      !(await mb.canEncodeVideo("avc", { width: 1280, height: 720 }))
    ) {
      return null;
    }
    const width = track.displayWidth;
    const height = track.displayHeight;
    const seconds = await input.computeDuration();
    const shortEdge = Math.min(width, height);
    const ownBitrate = seconds > 0 ? (file.size * 8) / seconds : null;
    // Already small: nothing to gain.
    if (
      !convert &&
      shortEdge <= VIDEO_SHORT_EDGE &&
      ownBitrate !== null &&
      ownBitrate <= VIDEO_BITRATE * 1.3
    ) {
      return null;
    }
    const edge = quality === "hd" ? HD_VIDEO_SHORT_EDGE : VIDEO_SHORT_EDGE;
    const resize =
      shortEdge > edge
        ? width >= height
          ? { height: edge }
          : { width: edge }
        : {};
    // H.264 needs about a third more than HEVC for the same picture.
    // A whole number: WebCodecs refuses a fractional bitrate.
    const bitrate =
      quality === "hd"
        ? Math.round(
            Math.min(
              HD_VIDEO_BITRATE_MAX,
              Math.max(HD_VIDEO_BITRATE_MIN, (ownBitrate ?? 0) * 1.3),
            ),
          )
        : VIDEO_BITRATE;
    // A 60 fps phone video written again goes at 30 fps (as WhatsApp sends
    // it): the browser's encoder overshoots its bitrate at 60 (Anurag's
    // 44 s screen recording came out 36.6 MB in HD at 60 fps, 22.6 MB at
    // 30, from 36.3 MB).
    const frameRate =
      convert &&
      (await track.computePacketStats(120)).averagePacketRate >
        MAX_FRAME_RATE + 1
        ? MAX_FRAME_RATE
        : undefined;
    // HD keeps sound that plays everywhere as it is.
    const keepSound =
      quality === "hd" &&
      soundPlaysEverywhere(await input.getPrimaryAudioTrack());
    const audioCodec = (await mb.canEncodeAudio("aac")) ? "aac" : undefined;
    const output = new mb.Output({
      format: new mb.Mp4OutputFormat({ fastStart: "in-memory" }),
      target: new mb.BufferTarget(),
    });
    const conversion = await mb.Conversion.init({
      input,
      output,
      video: {
        ...resize,
        ...(frameRate ? { frameRate } : {}),
        codec: "avc",
        quality: new mb.Quality({ bitrate }),
      },
      audio:
        audioCodec && !keepSound
          ? {
              codec: audioCodec,
              quality: new mb.Quality({
                bitrate:
                  quality === "hd" ? HD_AUDIO_BITRATE : VIDEO_AUDIO_BITRATE,
              }),
            }
          : {},
      showWarnings: false,
    });
    if (!conversion.isValid) return null;
    conversion.onProgress = (fraction) => onProgress(fraction);
    await conversion.execute();
    const buffer = output.target.buffer;
    if (!buffer) return null;
    // A copy made only to save space must be worth it; one that makes the
    // video play everywhere is sent whatever its size.
    if (!convert && buffer.byteLength > file.size * WORTH_IT) return null;
    const scale = shortEdge > edge ? edge / shortEdge : 1;
    return {
      file: new Blob([buffer], { type: "video/mp4" }),
      mimeType: "video/mp4",
      name: renamed(name, ".mp4"),
      width: Math.round(width * scale),
      height: Math.round(height * scale),
      durationMs: Math.round(seconds * 1000),
    };
  } catch {
    return null;
  } finally {
    input.dispose();
  }
}

/** A smaller AAC (.m4a) file, or null when it can't be made or isn't needed. */
export async function shrinkAudio(
  file: Blob,
  name: string,
  durationMs: number | undefined,
  onProgress: (fraction: number) => void,
): Promise<Prepared | null> {
  // Voice messages and other light files go as they are.
  if (
    durationMs &&
    (file.size * 8) / (durationMs / 1000) <= AUDIO_BITRATE * 1.2
  ) {
    return null;
  }
  const mb = await import("mediabunny");
  if (
    typeof AudioEncoder === "undefined" ||
    !(await mb.canEncodeAudio("aac"))
  ) {
    return null;
  }
  const input = new mb.Input({
    formats: mb.ALL_FORMATS,
    source: new mb.BlobSource(file),
  });
  try {
    const output = new mb.Output({
      format: new mb.Mp4OutputFormat({ fastStart: "in-memory" }),
      target: new mb.BufferTarget(),
    });
    const conversion = await mb.Conversion.init({
      input,
      output,
      video: { discard: true },
      audio: {
        codec: "aac",
        quality: new mb.Quality({ bitrate: AUDIO_BITRATE }),
      },
    });
    if (!conversion.isValid) return null;
    conversion.onProgress = (fraction) => onProgress(fraction);
    await conversion.execute();
    const buffer = output.target.buffer;
    if (!buffer || buffer.byteLength > file.size * WORTH_IT) return null;
    return {
      file: new Blob([buffer], { type: "audio/mp4" }),
      mimeType: "audio/mp4",
      name: renamed(name, ".m4a"),
      ...(durationMs !== undefined ? { durationMs } : {}),
    };
  } catch {
    return null;
  } finally {
    input.dispose();
  }
}

/**
 * The file as it will be sent at `quality`. Photos are always re-drawn;
 * a video not in H.264 is always written again (prepareVideo); other
 * videos and audio change only in Standard, and only when it helps.
 */
export async function prepareForSending(
  file: OutgoingFile,
  quality: SendQuality,
  onProgress: (fraction: number) => void,
): Promise<Prepared | null> {
  if (!hasQualityChoice(file)) return null;
  const source = file.original ?? file.file;
  if (file.kind === "image") return encodePhoto(source, file.name, quality);
  if (file.kind === "video") {
    return prepareVideo(source, file.name, quality, onProgress);
  }
  if (quality === "hd") return null;
  return shrinkAudio(source, file.name, file.durationMs, onProgress);
}
