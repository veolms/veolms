/**
 * Trimming a video and taking its sound off, in the sender's browser
 * (WebCodecs, through Mediabunny, loaded only when needed). Nothing outside
 * the trim is ever in the file that is sent.
 */
import { clipRange, type VideoEdits } from "@veolms/image-editor";

import type { SendQuality } from "../mediaQuality";

/** The short side and bitrates of Standard, as mediaQuality.ts has them. */
const STANDARD_EDGE = 720;
const STANDARD_BITRATE = 1_800_000;
const STANDARD_AUDIO = 96_000;
const HD_AUDIO = 160_000;

/** What can be done to a video here. */
export interface VideoAbilities {
  trim: boolean;
  mute: boolean;
}

/**
 * A trim has to read and write frames, which this browser may not do for
 * this kind of video (WebCodecs missing, or HEVC without a decoder); taking
 * the sound off only leaves its track out.
 */
export async function videoAbilities(file: Blob): Promise<VideoAbilities> {
  try {
    const mb = await import("mediabunny");
    const input = new mb.Input({
      formats: mb.ALL_FORMATS,
      source: new mb.BlobSource(file),
    });
    try {
      const track = await input.getPrimaryVideoTrack();
      if (!track) return { trim: false, mute: false };
      const trim =
        typeof VideoEncoder !== "undefined" &&
        (await track.canDecode()) &&
        (await mb.canEncodeVideo("avc", { width: 1280, height: 720 }));
      return { trim, mute: true };
    } finally {
      input.dispose();
    }
  } catch {
    return { trim: false, mute: false };
  }
}

export interface EditedVideo {
  file: Blob;
  mimeType: string;
  name: string;
  width: number;
  height: number;
  durationMs: number;
}

/**
 * The video with its edits. Standard makes it 720p as usual; HD keeps its
 * size, and its picture untouched where the cut allows that (only the sound
 * taken off, or a cut that falls on whole frames), else written again at
 * the original's own bitrate.
 */
export async function renderEditedVideo(
  file: Blob,
  name: string,
  edits: VideoEdits,
  quality: SendQuality,
  onProgress: (fraction: number) => void,
): Promise<EditedVideo> {
  const mb = await import("mediabunny");
  const input = new mb.Input({
    formats: mb.ALL_FORMATS,
    source: new mb.BlobSource(file),
  });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new Error("This video could not be read.");
    const width = track.displayWidth;
    const height = track.displayHeight;
    const seconds = await input.computeDuration();
    const { start, end, length } = clipRange(edits, seconds);
    const shortEdge = Math.min(width, height);
    const trimmed = edits.start !== null || edits.end !== null;
    // Only the sound is taken off a video this browser can't read frames of.
    const writable =
      typeof VideoEncoder !== "undefined" &&
      (await track.canDecode()) &&
      (await mb.canEncodeVideo("avc", { width: 1280, height: 720 }));
    const shrink =
      writable && quality === "standard" && shortEdge > STANDARD_EDGE;
    const scale = shrink ? STANDARD_EDGE / shortEdge : 1;
    const ownBitrate = seconds > 0 ? (file.size * 8) / seconds : 8_000_000;
    const bitrate =
      quality === "standard"
        ? Math.min(STANDARD_BITRATE, Math.max(400_000, ownBitrate))
        : Math.max(1_500_000, ownBitrate * 1.1);
    const audioCodec = (await mb.canEncodeAudio("aac")) ? "aac" : undefined;
    const output = new mb.Output({
      format: new mb.Mp4OutputFormat({ fastStart: "in-memory" }),
      target: new mb.BufferTarget(),
    });
    const conversion = await mb.Conversion.init({
      input,
      output,
      ...(trimmed ? { trim: { start, end } } : {}),
      // Copied only when the cut is exact; never a frame outside it.
      copy: { boundaryPolicy: "shrink", boundaryTolerance: 0 },
      video: {
        ...(shrink
          ? width >= height
            ? { height: STANDARD_EDGE }
            : { width: STANDARD_EDGE }
          : {}),
        ...(trimmed || (writable && quality === "standard")
          ? { codec: "avc" as const, quality: new mb.Quality({ bitrate }) }
          : {}),
      },
      audio: edits.muted
        ? { discard: true }
        : audioCodec && trimmed
          ? {
              codec: audioCodec,
              quality: new mb.Quality({
                bitrate: quality === "standard" ? STANDARD_AUDIO : HD_AUDIO,
              }),
            }
          : {},
      showWarnings: false,
    });
    if (!conversion.isValid) throw new Error("This video could not be cut.");
    conversion.onProgress = (fraction) => onProgress(fraction);
    await conversion.execute();
    const buffer = output.target.buffer;
    if (!buffer) throw new Error("This video could not be cut.");
    return {
      file: new Blob([buffer], { type: "video/mp4" }),
      mimeType: "video/mp4",
      name: `${name.replace(/\.[^.]+$/, "")}.mp4`,
      width: Math.round(width * scale),
      height: Math.round(height * scale),
      durationMs: Math.round(length * 1000),
    };
  } finally {
    input.dispose();
  }
}
